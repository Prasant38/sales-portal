import { HttpError } from './errors';
import { getJson, getText, putJson, Storage } from './storage';

const USERS_KEY = 'users.json';
const SECRET_KEY = '.auth-secret';
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const PBKDF2_ITERATIONS = 100_000;

interface UserRecord {
  username: string;
  salt: string;
  hash: string;
  iterations: number;
  /** Incremented on logout/password change; tokens carrying an older version are rejected. */
  tokenVersion: number;
}

interface TokenPayload {
  u: string;
  v: number;
  exp: number;
}

export interface AuthUser {
  username: string;
}

export interface LoginResult {
  token: string;
  user: AuthUser;
  expiresAt: number;
}

const subtle = globalThis.crypto.subtle;
const encoder = new TextEncoder();

/**
 * Password + token handling built only on Web Crypto so the same code runs on Node and in
 * Cloudflare Workers. Users live in `users.json` in the Storage backend.
 */
export class AuthService {
  private secretKey: Promise<CryptoKey> | null = null;

  constructor(private storage: Storage, private configuredSecret?: string) {}

  /** Creates the default admin/admin account when no users exist. Returns true when it did. */
  async ensureDefaultUser(): Promise<boolean> {
    const users = await this.loadUsers();
    if (users.length) return false;
    await this.saveUsers([await createUser('admin', 'admin')]);
    return true;
  }

  async login(username: string, password: string): Promise<LoginResult> {
    const users = await this.loadUsers();
    const user = users.find(u => u.username.toLowerCase() === String(username ?? '').trim().toLowerCase());
    if (!user || !(await verifyPassword(user, String(password ?? '')))) {
      throw new HttpError(401, 'Invalid username or password');
    }
    const exp = Date.now() + TOKEN_TTL_MS;
    const token = await this.sign({ u: user.username, v: user.tokenVersion, exp });
    return { token, user: { username: user.username }, expiresAt: exp };
  }

  /** Invalidates every token of the user that owns this token. */
  async logout(token: string | null): Promise<void> {
    const payload = token ? await this.verify(token) : null;
    if (!payload) return;
    const users = await this.loadUsers();
    const user = users.find(u => u.username === payload.u);
    if (!user) return;
    user.tokenVersion += 1;
    await this.saveUsers(users);
  }

  async changePassword(username: string, currentPassword: string, newPassword: string): Promise<void> {
    const users = await this.loadUsers();
    const user = users.find(u => u.username === username);
    if (!user) throw new HttpError(404, 'User not found');
    if (!(await verifyPassword(user, String(currentPassword ?? '')))) throw new HttpError(400, 'Current password is incorrect');
    if (!newPassword || String(newPassword).length < 4) throw new HttpError(400, 'New password must be at least 4 characters');
    const fresh = await createUser(user.username, String(newPassword));
    user.salt = fresh.salt;
    user.hash = fresh.hash;
    user.iterations = fresh.iterations;
    await this.saveUsers(users);
  }

  /** Returns the authenticated user for a bearer token, or null when it is missing/invalid/expired. */
  async authenticate(authorizationHeader: string | null | undefined): Promise<AuthUser | null> {
    const token = extractToken(authorizationHeader);
    const payload = token ? await this.verify(token) : null;
    return payload ? { username: payload.u } : null;
  }

  async verify(token: string): Promise<TokenPayload | null> {
    const [body, sig] = token.split('.');
    if (!body || !sig) return null;
    const expected = await this.hmac(body);
    if (!constantTimeEqual(expected, sig)) return null;
    let payload: TokenPayload;
    try {
      payload = JSON.parse(base64UrlDecode(body)) as TokenPayload;
    } catch {
      return null;
    }
    if (!payload.u || typeof payload.exp !== 'number' || payload.exp < Date.now()) return null;
    const users = await this.loadUsers();
    const user = users.find(u => u.username === payload.u);
    if (!user || user.tokenVersion !== payload.v) return null;
    return payload;
  }

  private async sign(payload: TokenPayload): Promise<string> {
    const body = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
    return `${body}.${await this.hmac(body)}`;
  }

  private async hmac(data: string): Promise<string> {
    const key = await this.getSecretKey();
    const sig = await subtle.sign('HMAC', key, encoder.encode(data));
    return base64UrlEncode(new Uint8Array(sig));
  }

  private getSecretKey(): Promise<CryptoKey> {
    if (!this.secretKey) {
      this.secretKey = (async () => {
        const secret = this.configuredSecret || (await this.loadOrCreateSecret());
        return subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      })();
    }
    return this.secretKey;
  }

  private async loadOrCreateSecret(): Promise<string> {
    const existing = (await getText(this.storage, SECRET_KEY))?.trim();
    if (existing) return existing;
    // Several cold isolates may race here: only the first write wins, and everyone re-reads that value
    await this.storage.putIfAbsent(SECRET_KEY, encoder.encode(toHex(randomBytes(32))));
    const stored = (await getText(this.storage, SECRET_KEY))?.trim();
    if (!stored) throw new Error('Unable to initialise the auth secret');
    return stored;
  }

  private async loadUsers(): Promise<UserRecord[]> {
    const users = await getJson<UserRecord[]>(this.storage, USERS_KEY);
    if (!Array.isArray(users)) return [];
    // Records written by the old scrypt-based implementation cannot be verified here; start over.
    if (users.some(u => typeof u.iterations !== 'number')) {
      console.warn('users.json uses an unsupported format; recreating the default admin/admin account');
      return [];
    }
    return users;
  }

  private saveUsers(users: UserRecord[]): Promise<void> {
    return putJson(this.storage, USERS_KEY, users);
  }
}

export function extractToken(authorizationHeader: string | null | undefined): string | null {
  if (authorizationHeader?.startsWith('Bearer ')) return authorizationHeader.slice(7).trim() || null;
  return null;
}

async function createUser(username: string, password: string): Promise<UserRecord> {
  const salt = toHex(randomBytes(16));
  return { username, salt, hash: await derive(password, salt, PBKDF2_ITERATIONS), iterations: PBKDF2_ITERATIONS, tokenVersion: 1 };
}

async function verifyPassword(user: UserRecord, password: string): Promise<boolean> {
  const hash = await derive(password, user.salt, user.iterations);
  return constantTimeEqual(hash, user.hash);
}

async function derive(password: string, saltHex: string, iterations: number): Promise<string> {
  const key = await subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(saltHex), iterations }, key, 256);
  return toHex(new Uint8Array(bits));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function randomBytes(n: number): Uint8Array {
  const bytes = new Uint8Array(n);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
