export interface Variant {
  id: string;
  name: string;
  defaultPrice?: number;
}

export interface Product {
  id: string;
  name: string;
  variants: Variant[];
}

export interface LineItem {
  quantity: number;
  price: number;
}

export interface Invoice {
  invoiceNumber: string;
  date: string;
  partyName: string;
  items: Record<string, Record<string, LineItem>>;
  debitAmount: number;
  debitOverride: boolean;
  credit: number;
  discount: number;
  balance: number;
}

export interface InvoiceRecord extends Invoice {
  year: number;
  month: number;
}

export interface PartySummary {
  name: string;
  balance: number;
  invoices: number;
  turnover: number;
}

export interface Party {
  id: string;
  name: string;
  address: string;
  city: string;
  phone: string;
  secondaryPhone: string;
  openingBalance: number;
}

export interface MonthStat {
  month: number;
  name: string;
  turnover: number;
  collected: number;
  discount: number;
  invoices: number;
  quantity: number;
}

export interface VariantStat {
  id: string;
  name: string;
  quantity: number;
  amount: number;
}

export interface ProductStat {
  id: string;
  name: string;
  quantity: number;
  amount: number;
  variants: VariantStat[];
  monthly: number[];
}

export interface PartyStat {
  name: string;
  turnover: number;
  collected: number;
  balance: number;
  invoices: number;
}

export interface Dashboard {
  year: number;
  kpis: {
    turnover: number;
    collected: number;
    discount: number;
    outstanding: number;
    invoices: number;
    parties: number;
    totalQuantity: number;
    averageInvoice: number;
    averageMonthlyTurnover: number;
    collectionRate: number;
    currentMonth: { name: string; turnover: number; invoices: number };
    momGrowth: number | null;
  };
  monthly: MonthStat[];
  products: ProductStat[];
  topParties: PartyStat[];
  outstandingParties: PartyStat[];
  recent: InvoiceRecord[];
}

export const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

export const SINGLE_VARIANT_KEY = '_';

export function lineAmount(line?: LineItem | null): number {
  if (!line) return 0;
  return Math.round(((Number(line.quantity) || 0) * (Number(line.price) || 0)) * 100) / 100;
}

export function productTotals(inv: Invoice, product: Product): { quantity: number; amount: number } {
  const lines = inv.items?.[product.id] ?? {};
  const keys = product.variants.length ? product.variants.map(v => v.id) : [SINGLE_VARIANT_KEY];
  let quantity = 0;
  let amount = 0;
  for (const key of keys) {
    const line = lines[key];
    if (!line) continue;
    quantity += Number(line.quantity) || 0;
    amount += lineAmount(line);
  }
  return { quantity: Math.round(quantity * 100) / 100, amount: Math.round(amount * 100) / 100 };
}
