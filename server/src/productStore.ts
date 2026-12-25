import fs from 'fs/promises';
import { DATA_DIR, PRODUCTS_FILE } from './config';
import { Product, ProductsConfig, Variant } from './types';

const DEFAULT_CONFIG: ProductsConfig = {
  products: [
    {
      id: 'poha',
      name: 'POHA',
      variants: [
        { id: '1kg', name: '1KG' },
        { id: '800gm', name: '800Gm' },
        { id: 'loose', name: 'Loose' }
      ]
    },
    {
      id: 'murmura',
      name: 'Murmura',
      variants: [
        { id: '400g', name: '400G' },
        { id: '500gm', name: '500Gm' },
        { id: 'loose', name: 'Loose' }
      ]
    },
    { id: 'pasta', name: 'Pasta', variants: [] }
  ]
};

export function slugify(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'item';
}

export class ProductStore {
  private cache: ProductsConfig | null = null;

  async load(): Promise<ProductsConfig> {
    if (this.cache) return this.cache;
    await fs.mkdir(DATA_DIR, { recursive: true });
    try {
      const raw = await fs.readFile(PRODUCTS_FILE, 'utf8');
      this.cache = JSON.parse(raw) as ProductsConfig;
    } catch {
      this.cache = structuredClone(DEFAULT_CONFIG);
      await this.save(this.cache);
    }
    return this.cache;
  }

  async save(config: ProductsConfig): Promise<void> {
    this.cache = config;
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(PRODUCTS_FILE, JSON.stringify(config, null, 2), 'utf8');
  }

  async list(): Promise<Product[]> {
    return (await this.load()).products;
  }

  async addProduct(name: string, variants: { name: string; defaultPrice?: number }[]): Promise<Product> {
    const config = await this.load();
    const trimmed = name.trim();
    if (!trimmed) throw new HttpError(400, 'Product name is required');
    if (config.products.some(p => p.name.toLowerCase() === trimmed.toLowerCase())) {
      throw new HttpError(409, `Product "${trimmed}" already exists`);
    }
    const id = uniqueId(slugify(trimmed), config.products.map(p => p.id));
    const product: Product = { id, name: trimmed, variants: [] };
    for (const v of variants) {
      product.variants.push(buildVariant(product, v.name, v.defaultPrice));
    }
    config.products.push(product);
    await this.save(config);
    return product;
  }

  async updateProduct(id: string, patch: { name?: string }): Promise<Product> {
    const config = await this.load();
    const product = findProduct(config, id);
    if (patch.name !== undefined) {
      const trimmed = patch.name.trim();
      if (!trimmed) throw new HttpError(400, 'Product name is required');
      if (config.products.some(p => p.id !== id && p.name.toLowerCase() === trimmed.toLowerCase())) {
        throw new HttpError(409, `Product "${trimmed}" already exists`);
      }
      product.name = trimmed;
    }
    await this.save(config);
    return product;
  }

  async removeProduct(id: string): Promise<void> {
    const config = await this.load();
    findProduct(config, id);
    config.products = config.products.filter(p => p.id !== id);
    await this.save(config);
  }

  async addVariant(productId: string, name: string, defaultPrice?: number): Promise<Product> {
    const config = await this.load();
    const product = findProduct(config, productId);
    product.variants.push(buildVariant(product, name, defaultPrice));
    await this.save(config);
    return product;
  }

  async updateVariant(productId: string, variantId: string, patch: { name?: string; defaultPrice?: number | null }): Promise<Product> {
    const config = await this.load();
    const product = findProduct(config, productId);
    const variant = product.variants.find(v => v.id === variantId);
    if (!variant) throw new HttpError(404, 'Variant not found');
    if (patch.name !== undefined) {
      const trimmed = patch.name.trim();
      if (!trimmed) throw new HttpError(400, 'Variant name is required');
      if (product.variants.some(v => v.id !== variantId && v.name.toLowerCase() === trimmed.toLowerCase())) {
        throw new HttpError(409, `Variant "${trimmed}" already exists`);
      }
      variant.name = trimmed;
    }
    if (patch.defaultPrice !== undefined) {
      if (patch.defaultPrice === null) delete variant.defaultPrice;
      else variant.defaultPrice = Number(patch.defaultPrice);
    }
    await this.save(config);
    return product;
  }

  async removeVariant(productId: string, variantId: string): Promise<Product> {
    const config = await this.load();
    const product = findProduct(config, productId);
    if (!product.variants.some(v => v.id === variantId)) throw new HttpError(404, 'Variant not found');
    product.variants = product.variants.filter(v => v.id !== variantId);
    await this.save(config);
    return product;
  }
}

function buildVariant(product: Product, name: string, defaultPrice?: number): Variant {
  const trimmed = (name ?? '').trim();
  if (!trimmed) throw new HttpError(400, 'Variant name is required');
  if (product.variants.some(v => v.name.toLowerCase() === trimmed.toLowerCase())) {
    throw new HttpError(409, `Variant "${trimmed}" already exists on ${product.name}`);
  }
  const variant: Variant = {
    id: uniqueId(slugify(trimmed), product.variants.map(v => v.id)),
    name: trimmed
  };
  if (defaultPrice !== undefined && defaultPrice !== null && !Number.isNaN(Number(defaultPrice))) {
    variant.defaultPrice = Number(defaultPrice);
  }
  return variant;
}

function findProduct(config: ProductsConfig, id: string): Product {
  const product = config.products.find(p => p.id === id);
  if (!product) throw new HttpError(404, 'Product not found');
  return product;
}

function uniqueId(base: string, existing: string[]): string {
  let id = base;
  let n = 2;
  while (existing.includes(id)) id = `${base}-${n++}`;
  return id;
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
