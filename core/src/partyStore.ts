import { HttpError } from './errors';
import { getJson, putJson, Storage } from './storage';
import { Party } from './types';
import { slugify } from './productStore';

const PARTIES_KEY = 'parties.json';

export class PartyStore {
  constructor(private storage: Storage) {}

  async list(): Promise<Party[]> {
    const parties = await getJson<Party[]>(this.storage, PARTIES_KEY);
    return Array.isArray(parties) ? parties.sort((a, b) => a.name.localeCompare(b.name)) : [];
  }

  async get(id: string): Promise<Party> {
    const party = (await this.list()).find(p => p.id === id);
    if (!party) throw new HttpError(404, 'Party not found');
    return party;
  }

  async findByName(name: string): Promise<Party | undefined> {
    const key = normalise(name);
    return (await this.list()).find(p => normalise(p.name) === key);
  }

  async create(input: Partial<Party>): Promise<Party> {
    const parties = await this.list();
    const party = sanitise(input);
    if (parties.some(p => normalise(p.name) === normalise(party.name))) {
      throw new HttpError(409, `Party "${party.name}" already exists`);
    }
    party.id = uniqueId(slugify(party.name), parties.map(p => p.id));
    parties.push(party);
    await this.save(parties);
    return party;
  }

  async update(id: string, input: Partial<Party>): Promise<Party> {
    const parties = await this.list();
    const idx = parties.findIndex(p => p.id === id);
    if (idx < 0) throw new HttpError(404, 'Party not found');
    const party = sanitise({ ...parties[idx], ...input, id });
    if (parties.some(p => p.id !== id && normalise(p.name) === normalise(party.name))) {
      throw new HttpError(409, `Party "${party.name}" already exists`);
    }
    parties[idx] = party;
    await this.save(parties);
    return party;
  }

  async remove(id: string): Promise<void> {
    const parties = await this.list();
    if (!parties.some(p => p.id === id)) throw new HttpError(404, 'Party not found');
    await this.save(parties.filter(p => p.id !== id));
  }

  /** Creates a bare record for a party name typed on an invoice when it is not in the master list yet. */
  async ensure(name: string): Promise<Party> {
    const existing = await this.findByName(name);
    if (existing) return existing;
    return this.create({ name });
  }

  private save(parties: Party[]): Promise<void> {
    return putJson(this.storage, PARTIES_KEY, parties);
  }
}

function sanitise(input: Partial<Party>): Party {
  const name = String(input.name ?? '').trim();
  if (!name) throw new HttpError(400, 'Party name is required');
  const openingBalance = Number(input.openingBalance ?? 0);
  if (Number.isNaN(openingBalance)) throw new HttpError(400, 'Opening balance must be a number');
  return {
    id: String(input.id ?? ''),
    name,
    address: String(input.address ?? '').trim(),
    city: String(input.city ?? '').trim(),
    phone: String(input.phone ?? '').trim(),
    secondaryPhone: String(input.secondaryPhone ?? '').trim(),
    openingBalance: Math.round(openingBalance * 100) / 100
  };
}

export function normalise(name: string): string {
  return name.trim().toLowerCase();
}

function uniqueId(base: string, existing: string[]): string {
  let id = base;
  let n = 2;
  while (existing.includes(id)) id = `${base}-${n++}`;
  return id;
}
