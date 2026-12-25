import fs from 'fs/promises';
import path from 'path';
import { HttpError, Storage } from '@portal/core';

/** Stores every object as a file inside DATA_DIR (e.g. data\2026Data.xlsx). */
export class FsStorage implements Storage {
  constructor(private dir: string) {}

  async get(key: string): Promise<Uint8Array | null> {
    try {
      return new Uint8Array(await fs.readFile(this.resolve(key)));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async put(key: string, data: Uint8Array): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true });
    const target = this.resolve(key);
    const tmp = `${target}.tmp`;
    try {
      await fs.writeFile(tmp, data);
      await fs.rename(tmp, target);
    } catch (err) {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
        throw new HttpError(423, `${key} is open in another program. Close it and try again.`);
      }
      throw err;
    }
  }

  async putIfAbsent(key: string, data: Uint8Array): Promise<boolean> {
    await fs.mkdir(this.dir, { recursive: true });
    try {
      await fs.writeFile(this.resolve(key), data, { flag: 'wx' });
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    await fs.rm(this.resolve(key), { force: true });
  }

  async list(prefix = ''): Promise<string[]> {
    await fs.mkdir(this.dir, { recursive: true });
    const files = await fs.readdir(this.dir);
    return files.filter(f => f.startsWith(prefix));
  }

  private resolve(key: string): string {
    const safe = path.basename(key);
    if (safe !== key) throw new HttpError(400, 'Invalid storage key');
    return path.join(this.dir, safe);
  }
}
