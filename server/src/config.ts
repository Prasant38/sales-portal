import path from 'path';

export const DATA_DIR = process.env.DATA_DIR || path.resolve(__dirname, '..', '..', 'data');
export const PORT = Number(process.env.PORT) || 3000;
export const PRODUCTS_FILE = path.join(DATA_DIR, 'products.json');

export function yearFile(year: number): string {
  return path.join(DATA_DIR, `${year}Data.xlsx`);
}
