import { Storage } from '@portal/core';

/**
 * Stores every object as a BLOB row in a D1 (SQLite) database – free on Cloudflare, no card needed,
 * strongly consistent. Workbooks are ~25 KB each; D1 allows rows up to 1 MB.
 */
export class D1Storage implements Storage {
  private ready: Promise<void> | null = null;

  constructor(private db: D1Database) {}

  async get(key: string): Promise<Uint8Array | null> {
    await this.init();
    const row = await this.db.prepare('SELECT data FROM objects WHERE key = ?1').bind(key).first<{ data: ArrayBuffer }>();
    return row ? new Uint8Array(row.data) : null;
  }

  async put(key: string, data: Uint8Array): Promise<void> {
    await this.init();
    const blob = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    await this.db
      .prepare(
        'INSERT INTO objects (key, data, updated_at) VALUES (?1, ?2, ?3) ' +
          'ON CONFLICT(key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at'
      )
      .bind(key, blob, new Date().toISOString())
      .run();
  }

  async putIfAbsent(key: string, data: Uint8Array): Promise<boolean> {
    await this.init();
    const blob = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    const result = await this.db
      .prepare('INSERT OR IGNORE INTO objects (key, data, updated_at) VALUES (?1, ?2, ?3)')
      .bind(key, blob, new Date().toISOString())
      .run();
    return (result.meta.changes ?? 0) > 0;
  }

  async delete(key: string): Promise<void> {
    await this.init();
    await this.db.prepare('DELETE FROM objects WHERE key = ?1').bind(key).run();
  }

  async list(prefix = ''): Promise<string[]> {
    await this.init();
    const escaped = prefix.replace(/[\\%_]/g, m => `\\${m}`);
    const { results } = await this.db
      .prepare("SELECT key FROM objects WHERE key LIKE ?1 ESCAPE '\\' ORDER BY key")
      .bind(`${escaped}%`)
      .all<{ key: string }>();
    return results.map(r => r.key);
  }

  private init(): Promise<void> {
    this.ready ??= this.db
      .prepare('CREATE TABLE IF NOT EXISTS objects (key TEXT PRIMARY KEY, data BLOB NOT NULL, updated_at TEXT NOT NULL)')
      .run()
      .then(() => undefined);
    return this.ready;
  }
}
