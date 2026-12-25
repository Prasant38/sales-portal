/**
 * Minimal blob store abstraction. Implemented with the local filesystem (Node server)
 * and with an R2 bucket (Cloudflare Worker). Keys are plain file names such as "2026Data.xlsx".
 */
export interface Storage {
  get(key: string): Promise<Uint8Array | null>;
  put(key: string, data: Uint8Array): Promise<void>;
  /** Writes only when the key does not exist yet; returns true when this call created it. */
  putIfAbsent(key: string, data: Uint8Array): Promise<boolean>;
  delete(key: string): Promise<void>;
  /** Keys that start with the given prefix (or all keys). */
  list(prefix?: string): Promise<string[]>;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export async function getText(storage: Storage, key: string): Promise<string | null> {
  const bytes = await storage.get(key);
  return bytes ? decoder.decode(bytes) : null;
}

export function putText(storage: Storage, key: string, text: string): Promise<void> {
  return storage.put(key, encoder.encode(text));
}

export async function getJson<T>(storage: Storage, key: string): Promise<T | null> {
  const text = await getText(storage, key);
  if (text === null) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export function putJson(storage: Storage, key: string, value: unknown): Promise<void> {
  return putText(storage, key, JSON.stringify(value, null, 2));
}
