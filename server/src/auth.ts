import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { NextFunction, Request, Response } from 'express';
import { DATA_DIR } from './config';
import { HttpError } from './productStore';

const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SECRET_FILE = path.join(DATA_DIR, '.auth-secret');
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

interface UserRecord {
  username: string;
  salt: string;
  hash: string;
}

interface TokenPayload {
  u: string;
  exp: number;
}

export interface AuthUser {
  username: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

export class AuthService {
  private secret = '';
  private users: UserRecord[] = [];
  /** Tokens revoked by logout, kept until they would have expired anyway. */
  private revoked = new Map<string, number>();

  async init(): Promise<void> {
    await fs.mkdir(DATA_DIR, { recursive: true });
    this.secret = process.env.AUTH_SECRET || (await this.loadOrCreateSecret());
    try {
      this.users = JSON.parse(await fs.readFile(USERS_FILE, 'utf8')) as UserRecord[];
    } catch {
      // First run: create the default admin/admin account
      const salt = crypto.randomBytes(16).toString('hex');
      this.users = [{ username: 'admin', salt, hash: hashPassword('admin', salt) }];
      await this.saveUsers();
      console.log('Created default user admin / admin');
    }
    setInterval(() => this.pruneRevoked(), 10 * 60 * 1000).unref();
  }

  login(username: string, password: string): { token: string; user: AuthUser; expiresAt: number } {
    const user = this.users.find(u => u.username.toLowerCase() === String(username ?? '').trim().toLowerCase());
    if (!user) throw new HttpError(401, 'Invalid username or password');
    const expected = Buffer.from(user.hash, 'hex');
    const actual = Buffer.from(hashPassword(String(password ?? ''), user.salt), 'hex');
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
      throw new HttpError(401, 'Invalid username or password');
    }
    const exp = Date.now() + TOKEN_TTL_MS;
    return { token: this.sign({ u: user.username, exp }), user: { username: user.username }, expiresAt: exp };
  }

  logout(token: string | null): void {
    const payload = token ? this.verify(token) : null;
    if (token && payload) this.revoked.set(token, payload.exp);
  }

  async changePassword(username: string, currentPassword: string, newPassword: string): Promise<void> {
    const user = this.users.find(u => u.username === username);
    if (!user) throw new HttpError(404, 'User not found');
    const actual = hashPassword(String(currentPassword ?? ''), user.salt);
    if (actual !== user.hash) throw new HttpError(400, 'Current password is incorrect');
    if (!newPassword || String(newPassword).length < 4) throw new HttpError(400, 'New password must be at least 4 characters');
    user.salt = crypto.randomBytes(16).toString('hex');
    user.hash = hashPassword(String(newPassword), user.salt);
    await this.saveUsers();
  }

  /** Express middleware: every /api route except login/logout requires a valid bearer token. */
  requireAuth = (req: Request, res: Response, next: NextFunction): void => {
    if (req.path === '/auth/login' || req.path === '/auth/logout') return next();
    const token = extractToken(req);
    const payload = token ? this.verify(token) : null;
    if (!payload) {
      res.status(401).json({ message: 'Please sign in' });
      return;
    }
    req.user = { username: payload.u };
    next();
  };

  verify(token: string): TokenPayload | null {
    const [body, sig] = token.split('.');
    if (!body || !sig) return null;
    const expected = this.hmac(body);
    if (expected.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) return null;
    try {
      const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
      if (!payload.u || typeof payload.exp !== 'number' || payload.exp < Date.now()) return null;
      if (this.revoked.has(token)) return null;
      return payload;
    } catch {
      return null;
    }
  }

  private sign(payload: TokenPayload): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${body}.${this.hmac(body)}`;
  }

  private hmac(data: string): string {
    return crypto.createHmac('sha256', this.secret).update(data).digest('base64url');
  }

  private async loadOrCreateSecret(): Promise<string> {
    try {
      return (await fs.readFile(SECRET_FILE, 'utf8')).trim();
    } catch {
      const secret = crypto.randomBytes(32).toString('hex');
      await fs.writeFile(SECRET_FILE, secret, 'utf8');
      return secret;
    }
  }

  private async saveUsers(): Promise<void> {
    await fs.writeFile(USERS_FILE, JSON.stringify(this.users, null, 2), 'utf8');
  }

  private pruneRevoked(): void {
    const now = Date.now();
    for (const [token, exp] of this.revoked) if (exp < now) this.revoked.delete(token);
  }
}

export function extractToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7).trim();
  return null;
}
