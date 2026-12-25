import { Invoice, InvoiceRecord, LineItem, Product, SINGLE_VARIANT_KEY } from './types';

export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function lineAmount(line: LineItem | undefined): number {
  if (!line) return 0;
  return round2((Number(line.quantity) || 0) * (Number(line.price) || 0));
}

/** Total quantity and amount for one product across its variants. */
export function productTotals(invoice: Invoice, product: Product): { quantity: number; amount: number } {
  const lines = invoice.items?.[product.id] ?? {};
  const keys = product.variants.length ? product.variants.map(v => v.id) : [SINGLE_VARIANT_KEY];
  let quantity = 0;
  let amount = 0;
  for (const key of keys) {
    const line = lines[key];
    if (!line) continue;
    quantity += Number(line.quantity) || 0;
    amount += lineAmount(line);
  }
  return { quantity: round2(quantity), amount: round2(amount) };
}

export function computedDebit(invoice: Invoice, products: Product[]): number {
  return round2(products.reduce((sum, p) => sum + productTotals(invoice, p).amount, 0));
}

/** Normalises numbers, drops unknown products/variants and recomputes the debit unless overridden. */
export function normaliseInvoice(input: Invoice, products: Product[]): Invoice {
  const items: Invoice['items'] = {};
  for (const product of products) {
    const src = input.items?.[product.id] ?? {};
    const keys = product.variants.length ? product.variants.map(v => v.id) : [SINGLE_VARIANT_KEY];
    const dst: Record<string, LineItem> = {};
    for (const key of keys) {
      const line = src[key];
      const quantity = Number(line?.quantity) || 0;
      const price = Number(line?.price) || 0;
      if (quantity || price) dst[key] = { quantity, price };
    }
    if (Object.keys(dst).length) items[product.id] = dst;
  }
  const normalised: Invoice = {
    invoiceNumber: String(input.invoiceNumber ?? '').trim(),
    date: String(input.date ?? '').slice(0, 10),
    partyName: String(input.partyName ?? '').trim(),
    items,
    debitAmount: 0,
    debitOverride: Boolean(input.debitOverride),
    credit: round2(Number(input.credit) || 0),
    discount: round2(Number(input.discount) || 0),
    balance: 0
  };
  const computed = computedDebit(normalised, products);
  normalised.debitAmount = normalised.debitOverride ? round2(Number(input.debitAmount) || 0) : computed;
  if (normalised.debitOverride && normalised.debitAmount === computed) normalised.debitOverride = false;
  return normalised;
}

export function sortChronologically<T extends Invoice>(invoices: T[]): T[] {
  return [...invoices].sort((a, b) =>
    a.date.localeCompare(b.date) || compareInvoiceNumbers(a.invoiceNumber, b.invoiceNumber)
  );
}

function compareInvoiceNumbers(a: string, b: string): number {
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
  return a.localeCompare(b, undefined, { numeric: true });
}

/**
 * Recomputes the running balance of every invoice: previous balance of the same party
 * (seeded with openingBalances, e.g. from the previous year) + debit - credit - discount.
 */
export function recomputeBalances(invoices: InvoiceRecord[], openingBalances: Record<string, number>): InvoiceRecord[] {
  const running: Record<string, number> = { ...openingBalances };
  const sorted = sortChronologically(invoices);
  for (const inv of sorted) {
    const key = partyKey(inv.partyName);
    const prev = running[key] ?? 0;
    inv.balance = round2(prev + inv.debitAmount - inv.credit - inv.discount);
    running[key] = inv.balance;
  }
  return sorted;
}

export function partyKey(name: string): string {
  return name.trim().toLowerCase();
}

export function closingBalances(invoices: InvoiceRecord[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const inv of sortChronologically(invoices)) {
    result[partyKey(inv.partyName)] = inv.balance;
  }
  return result;
}

/** Display name per party key (latest spelling wins). */
export function partyNames(invoices: InvoiceRecord[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const inv of sortChronologically(invoices)) {
    result[partyKey(inv.partyName)] = inv.partyName;
  }
  return result;
}
