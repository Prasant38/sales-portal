export interface Variant {
  id: string;
  name: string;
  defaultPrice?: number;
}

export interface Product {
  id: string;
  name: string;
  /** Empty array means the product has a single Quantity/Price pair (e.g. Pasta). */
  variants: Variant[];
}

export interface ProductsConfig {
  products: Product[];
}

export interface LineItem {
  quantity: number;
  /** Unit rate */
  price: number;
}

export interface Invoice {
  invoiceNumber: string;
  /** ISO date yyyy-mm-dd */
  date: string;
  partyName: string;
  /** productId -> variantId -> line. Single-variant products use the key "_" */
  items: Record<string, Record<string, LineItem>>;
  debitAmount: number;
  /** true when the user typed a Debit Amount different from the computed one */
  debitOverride: boolean;
  credit: number;
  discount: number;
  balance: number;
}

export interface InvoiceRecord extends Invoice {
  year: number;
  /** 1-12 */
  month: number;
}

export const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

export const SINGLE_VARIANT_KEY = '_';
