import { closingBalances, normaliseInvoice, partyKey, partyNames, productTotals, recomputeBalances, round2, lineAmount } from './calc';
import { HttpError } from './errors';
import { ExcelStore } from './excelStore';
import { PartyStore } from './partyStore';
import { ProductStore } from './productStore';
import { Invoice, InvoiceRecord, MONTHS, PartySummary, Product, SINGLE_VARIANT_KEY } from './types';

/** Serialises all workbook mutations so concurrent requests never clobber each other. */
class Mutex {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }
}

export class InvoiceService {
  private mutex = new Mutex();

  constructor(private products: ProductStore, private excel: ExcelStore, private partyStore: PartyStore) {}

  /** Makes sure the workbook for the given year exists (creates an empty 12-sheet file otherwise). */
  async ensureYear(year: number): Promise<boolean> {
    if (await this.excel.yearExists(year)) return false;
    const products = await this.products.list();
    await this.mutex.run(async () => {
      if (await this.excel.yearExists(year)) return;
      await this.excel.writeYear(year, [], products);
    });
    return true;
  }

  async years(): Promise<number[]> {
    const current = new Date().getFullYear();
    await this.ensureYear(current);
    return this.excel.listYears();
  }

  async list(year: number, month?: number): Promise<InvoiceRecord[]> {
    const products = await this.products.list();
    const all = await this.excel.readYear(year, products);
    const sorted = recomputeBalances(all, (await this.opening(year, products)).balances);
    return month ? sorted.filter(i => i.month === month) : sorted;
  }

  async get(year: number, invoiceNumber: string): Promise<InvoiceRecord> {
    const all = await this.list(year);
    const found = all.find(i => i.invoiceNumber === invoiceNumber);
    if (!found) throw new HttpError(404, `Invoice ${invoiceNumber} not found in ${year}`);
    return found;
  }

  async create(input: Invoice): Promise<InvoiceRecord> {
    const products = await this.products.list();
    const inv = this.validate(normaliseInvoice(input, products));
    const { year, month } = splitDate(inv.date);
    await this.partyStore.ensure(inv.partyName);
    return this.mutex.run(async () => {
      const all = await this.excel.readYear(year, products);
      if (all.some(i => i.invoiceNumber === inv.invoiceNumber)) {
        throw new HttpError(409, `Invoice ${inv.invoiceNumber} already exists in ${year}`);
      }
      all.push({ ...inv, year, month });
      const sorted = recomputeBalances(all, (await this.opening(year, products)).balances);
      await this.excel.writeYear(year, sorted, products);
      await this.propagateToLaterYears(year, products);
      return sorted.find(i => i.invoiceNumber === inv.invoiceNumber)!;
    });
  }

  async update(year: number, invoiceNumber: string, input: Invoice): Promise<InvoiceRecord> {
    const products = await this.products.list();
    const inv = this.validate(normaliseInvoice(input, products));
    const target = splitDate(inv.date);
    await this.partyStore.ensure(inv.partyName);
    return this.mutex.run(async () => {
      const all = await this.excel.readYear(year, products);
      const idx = all.findIndex(i => i.invoiceNumber === invoiceNumber);
      if (idx < 0) throw new HttpError(404, `Invoice ${invoiceNumber} not found in ${year}`);
      if (inv.invoiceNumber !== invoiceNumber && all.some(i => i.invoiceNumber === inv.invoiceNumber)) {
        throw new HttpError(409, `Invoice ${inv.invoiceNumber} already exists in ${year}`);
      }
      all.splice(idx, 1);
      if (target.year === year) {
        all.push({ ...inv, year, month: target.month });
        await this.excel.writeYear(year, recomputeBalances(all, (await this.opening(year, products)).balances), products);
      } else {
        // Date moved to another year: remove from this workbook and add to the other one
        await this.excel.writeYear(year, recomputeBalances(all, (await this.opening(year, products)).balances), products);
        const other = await this.excel.readYear(target.year, products);
        if (other.some(i => i.invoiceNumber === inv.invoiceNumber)) {
          throw new HttpError(409, `Invoice ${inv.invoiceNumber} already exists in ${target.year}`);
        }
        other.push({ ...inv, year: target.year, month: target.month });
        await this.excel.writeYear(target.year, recomputeBalances(other, (await this.opening(target.year, products)).balances), products);
      }
      await this.propagateToLaterYears(Math.min(year, target.year), products);
      const saved = await this.excel.readYear(target.year, products);
      return recomputeBalances(saved, (await this.opening(target.year, products)).balances).find(i => i.invoiceNumber === inv.invoiceNumber)!;
    });
  }

  async remove(year: number, invoiceNumber: string): Promise<void> {
    const products = await this.products.list();
    await this.mutex.run(async () => {
      const all = await this.excel.readYear(year, products);
      const idx = all.findIndex(i => i.invoiceNumber === invoiceNumber);
      if (idx < 0) throw new HttpError(404, `Invoice ${invoiceNumber} not found in ${year}`);
      all.splice(idx, 1);
      await this.excel.writeYear(year, recomputeBalances(all, (await this.opening(year, products)).balances), products);
      await this.propagateToLaterYears(year, products);
    });
  }

  /** Re-lays out every workbook with the current product definitions (after adding/removing products or variants). */
  async rewriteAll(): Promise<void> {
    const products = await this.products.list();
    await this.mutex.run(async () => {
      for (const year of await this.excel.listYears()) {
        const all = await this.excel.readYear(year, products);
        await this.excel.writeYear(year, recomputeBalances(all, (await this.opening(year, products)).balances), products);
      }
    });
  }

  /** Returns true when any workbook has quantities recorded for the product (or variant). */
  async productHasData(productId: string, variantId?: string): Promise<boolean> {
    const products = await this.products.list();
    for (const year of await this.excel.listYears()) {
      const all = await this.excel.readYear(year, products);
      for (const inv of all) {
        const lines = inv.items[productId];
        if (!lines) continue;
        if (variantId ? lines[variantId] : Object.keys(lines).length) return true;
      }
    }
    return false;
  }

  /** Every party (master list plus any name found on invoices) with its balance as of the end of `year`. */
  async parties(year: number): Promise<PartySummary[]> {
    const all = await this.list(year);
    const map = new Map<string, PartySummary>();
    for (const inv of all) {
      const key = partyKey(inv.partyName);
      const entry = map.get(key) ?? { name: inv.partyName, balance: 0, invoices: 0, turnover: 0 };
      entry.name = inv.partyName;
      entry.balance = inv.balance;
      entry.invoices += 1;
      entry.turnover = round2(entry.turnover + inv.debitAmount);
      map.set(key, entry);
    }
    const opening = await this.opening(year, await this.products.list());
    for (const [key, balance] of Object.entries(opening.balances)) {
      if (!map.has(key)) map.set(key, { name: opening.names[key] ?? key, balance, invoices: 0, turnover: 0 });
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  async dashboard(year: number) {
    const products = await this.products.list();
    const all = await this.list(year);
    const now = new Date();
    const currentMonth = now.getFullYear() === year ? now.getMonth() + 1 : 12;

    const monthly = MONTHS.map((name, i) => ({
      month: i + 1, name: name.slice(0, 3), turnover: 0, collected: 0, discount: 0, invoices: 0, quantity: 0
    }));
    const productStats = products.map(p => ({
      id: p.id, name: p.name, quantity: 0, amount: 0,
      variants: (p.variants.length ? p.variants : [{ id: SINGLE_VARIANT_KEY, name: p.name }]).map(v => ({ id: v.id, name: v.name, quantity: 0, amount: 0 })),
      monthly: MONTHS.map(() => 0)
    }));
    const partyMap = new Map<string, { name: string; turnover: number; collected: number; balance: number; invoices: number }>();

    let turnover = 0, collected = 0, discount = 0, totalQty = 0;
    for (const inv of all) {
      const m = monthly[inv.month - 1];
      m.turnover = round2(m.turnover + inv.debitAmount);
      m.collected = round2(m.collected + inv.credit);
      m.discount = round2(m.discount + inv.discount);
      m.invoices += 1;
      turnover += inv.debitAmount;
      collected += inv.credit;
      discount += inv.discount;

      products.forEach((p, pi) => {
        const totals = productTotals(inv, p);
        const stat = productStats[pi];
        stat.quantity = round2(stat.quantity + totals.quantity);
        stat.amount = round2(stat.amount + totals.amount);
        stat.monthly[inv.month - 1] = round2(stat.monthly[inv.month - 1] + totals.amount);
        m.quantity = round2(m.quantity + totals.quantity);
        totalQty += totals.quantity;
        for (const vs of stat.variants) {
          const line = inv.items[p.id]?.[vs.id];
          if (!line) continue;
          vs.quantity = round2(vs.quantity + (line.quantity || 0));
          vs.amount = round2(vs.amount + lineAmount(line));
        }
      });

      const key = partyKey(inv.partyName);
      const party = partyMap.get(key) ?? { name: inv.partyName, turnover: 0, collected: 0, balance: 0, invoices: 0 };
      party.turnover = round2(party.turnover + inv.debitAmount);
      party.collected = round2(party.collected + inv.credit);
      party.balance = inv.balance;
      party.invoices += 1;
      partyMap.set(key, party);
    }

    const parties = [...partyMap.values()];
    const outstanding = round2(parties.reduce((s, p) => s + Math.max(p.balance, 0), 0));
    const monthsElapsed = Math.max(1, Math.min(currentMonth, 12));
    const thisMonth = monthly[currentMonth - 1];
    const prevMonth = currentMonth > 1 ? monthly[currentMonth - 2] : null;

    return {
      year,
      kpis: {
        turnover: round2(turnover),
        collected: round2(collected),
        discount: round2(discount),
        outstanding,
        invoices: all.length,
        parties: parties.length,
        totalQuantity: round2(totalQty),
        averageInvoice: all.length ? round2(turnover / all.length) : 0,
        averageMonthlyTurnover: round2(turnover / monthsElapsed),
        collectionRate: turnover ? round2((collected / turnover) * 100) : 0,
        currentMonth: { name: MONTHS[currentMonth - 1], turnover: thisMonth.turnover, invoices: thisMonth.invoices },
        momGrowth: prevMonth && prevMonth.turnover ? round2(((thisMonth.turnover - prevMonth.turnover) / prevMonth.turnover) * 100) : null
      },
      monthly,
      products: productStats,
      topParties: [...parties].sort((a, b) => b.turnover - a.turnover).slice(0, 10),
      outstandingParties: parties.filter(p => p.balance > 0).sort((a, b) => b.balance - a.balance).slice(0, 10),
      recent: [...all].sort((a, b) => b.date.localeCompare(a.date) || b.invoiceNumber.localeCompare(a.invoiceNumber, undefined, { numeric: true })).slice(0, 8)
    };
  }

  /**
   * Balances carried into `year`: the party master's opening balances, overridden by the closing
   * balances of earlier years' workbooks (chained year after year).
   */
  private async opening(year: number, products: Product[]): Promise<Opening> {
    const years = (await this.excel.listYears()).filter(y => y < year).sort((a, b) => b - a);
    if (!years.length) {
      const master = await this.partyStore.list();
      const balances: Record<string, number> = {};
      const names: Record<string, string> = {};
      for (const p of master) {
        balances[partyKey(p.name)] = p.openingBalance || 0;
        names[partyKey(p.name)] = p.name;
      }
      return { balances, names };
    }
    // Recurse so that balances chain across several years
    const prev = years[0];
    const prevOpening = await this.opening(prev, products);
    const sorted = recomputeBalances(await this.excel.readYear(prev, products), prevOpening.balances);
    return {
      balances: { ...prevOpening.balances, ...closingBalances(sorted) },
      names: { ...prevOpening.names, ...partyNames(sorted) }
    };
  }

  /** After a change in `year`, later years' opening balances may have changed; rewrite them. */
  private async propagateToLaterYears(year: number, products: Product[]): Promise<void> {
    const later = (await this.excel.listYears()).filter(y => y > year).sort((a, b) => a - b);
    for (const y of later) {
      const all = await this.excel.readYear(y, products);
      if (!all.length) continue;
      await this.excel.writeYear(y, recomputeBalances(all, (await this.opening(y, products)).balances), products);
    }
  }

  private validate(inv: Invoice): Invoice {
    if (!inv.invoiceNumber) throw new HttpError(400, 'Invoice Number is required');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(inv.date) || Number.isNaN(new Date(inv.date).getTime())) {
      throw new HttpError(400, 'A valid Date is required');
    }
    if (!inv.partyName) throw new HttpError(400, 'Party Name is required');
    if (inv.credit < 0 || inv.discount < 0 || inv.debitAmount < 0) throw new HttpError(400, 'Amounts cannot be negative');
    return inv;
  }
}

function splitDate(iso: string): { year: number; month: number } {
  return { year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)) };
}

interface Opening {
  balances: Record<string, number>;
  names: Record<string, string>;
}




