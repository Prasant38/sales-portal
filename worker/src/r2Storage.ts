import { Storage } from '@portal/core';

/** Stores every object in an R2 bucket (e.g. key "2026Data.xlsx"). */
export class R2Storage implements Storage {
  constructor(private bucket: R2Bucket) {}

  async get(key: string): Promise<Uint8Array | null> {
    const object = await this.bucket.get(key);
    if (!object) return null;
    return new Uint8Array(await object.arrayBuffer());
  }

  async put(key: string, data: Uint8Array): Promise<void> {
    await this.bucket.put(key, data);
  }

  async putIfAbsent(key: string, data: Uint8Array): Promise<boolean> {
    // Best effort: R2 has no atomic create-if-absent for arbitrary keys
    if (await this.bucket.head(key)) return false;
    await this.bucket.put(key, data);
    return true;
  }

  async delete(key: string): Promise<void> {
    await this.bucket.delete(key);
  }

  async list(prefix = ''): Promise<string[]> {
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.bucket.list({ prefix, cursor });
      keys.push(...page.objects.map(o => o.key));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return keys;
  }
}
