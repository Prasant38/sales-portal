import ExcelJS from 'exceljs';
import { computedDebit, lineAmount, productTotals, round2 } from './calc';
import { HttpError } from './errors';
import { Storage } from './storage';
import { Invoice, InvoiceRecord, LineItem, MONTHS, Product, SINGLE_VARIANT_KEY } from './types';

const SIMPLE_BEFORE = ['Invoice Number', 'Date', 'Party Name'] as const;
const SIMPLE_AFTER = ['Debit Amount', 'Deposited-Credit', 'Discount', 'Balance'] as const;
const HEADER_ROWS = 3;
const TOTAL_LABEL = 'TOTAL';

type ColumnSpec =
  | { kind: 'simple'; field: string }
  | { kind: 'line'; productId: string; variantId: string; part: 'quantity' | 'price' }
  | { kind: 'total'; productId: string; part: 'quantity' | 'amount' };

interface Layout {
  columns: ColumnSpec[];
  /** 1-based column index lookup */
  index: Map<string, number>;
}

export function buildLayout(products: Product[]): Layout {
  const columns: ColumnSpec[] = [];
  for (const field of SIMPLE_BEFORE) columns.push({ kind: 'simple', field });
  for (const p of products) {
    if (p.variants.length) {
      for (const v of p.variants) {
        columns.push({ kind: 'line', productId: p.id, variantId: v.id, part: 'quantity' });
        columns.push({ kind: 'line', productId: p.id, variantId: v.id, part: 'price' });
      }
      columns.push({ kind: 'total', productId: p.id, part: 'quantity' });
      columns.push({ kind: 'total', productId: p.id, part: 'amount' });
    } else {
      columns.push({ kind: 'line', productId: p.id, variantId: SINGLE_VARIANT_KEY, part: 'quantity' });
      columns.push({ kind: 'line', productId: p.id, variantId: SINGLE_VARIANT_KEY, part: 'price' });
    }
  }
  for (const field of SIMPLE_AFTER) columns.push({ kind: 'simple', field });
  const index = new Map<string, number>();
  columns.forEach((c, i) => index.set(columnKey(c), i + 1));
  return { columns, index };
}

function columnKey(c: ColumnSpec): string {
  if (c.kind === 'simple') return `simple:${c.field}`;
  if (c.kind === 'line') return `line:${c.productId}:${c.variantId}:${c.part}`;
  return `total:${c.productId}:${c.part}`;
}

export function yearKey(year: number): string {
  return `${year}Data.xlsx`;
}

/** Reads and writes the yearly workbooks through a Storage backend (filesystem, R2, ...). */
export class ExcelStore {
  constructor(private storage: Storage) {}

  async yearExists(year: number): Promise<boolean> {
    return (await this.listYears()).includes(year);
  }

  async listYears(): Promise<number[]> {
    const keys = await this.storage.list();
    return keys
      .map(f => /^(\d{4})Data\.xlsx$/i.exec(f))
      .filter((m): m is RegExpExecArray => !!m)
      .map(m => Number(m[1]))
      .sort((a, b) => a - b);
  }

  /** Raw workbook bytes (for download), or null when the year has no file yet. */
  getYearFile(year: number): Promise<Uint8Array | null> {
    return this.storage.get(yearKey(year));
  }

  /** Reads every invoice from a year workbook. Returns [] when the file does not exist. */
  async readYear(year: number, products: Product[]): Promise<InvoiceRecord[]> {
    const bytes = await this.storage.get(yearKey(year));
    if (!bytes) return [];
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(toArrayBuffer(bytes));
    } catch (err) {
      throw new HttpError(500, `Unable to read ${yearKey(year)}: ${(err as Error).message}`);
    }
    const records: InvoiceRecord[] = [];
    MONTHS.forEach((monthName, idx) => {
      const ws = wb.getWorksheet(monthName);
      if (!ws) return;
      records.push(...parseSheet(ws, products, year, idx + 1));
    });
    return records;
  }

  /** Rewrites the whole workbook for a year from the given invoices using the current product layout. */
  async writeYear(year: number, invoices: InvoiceRecord[], products: Product[]): Promise<void> {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Portal';
    wb.modified = new Date();
    const layout = buildLayout(products);
    MONTHS.forEach((monthName, idx) => {
      const ws = wb.addWorksheet(monthName, { views: [{ state: 'frozen', xSplit: 3, ySplit: HEADER_ROWS }] });
      writeHeader(ws, layout, products);
      const rows = invoices.filter(i => i.month === idx + 1);
      rows.forEach(inv => writeInvoiceRow(ws, layout, products, inv));
      writeTotalsRow(ws, layout, rows.length);
    });
    const buffer = await wb.xlsx.writeBuffer();
    await this.storage.put(yearKey(year), new Uint8Array(buffer as ArrayBuffer));
  }
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function parseSheet(ws: ExcelJS.Worksheet, products: Product[], year: number, month: number): InvoiceRecord[] {
  const byName = new Map(products.map(p => [p.name.toLowerCase(), p]));
  const specs: (ColumnSpec | null)[] = [];
  const colCount = ws.actualColumnCount || ws.columnCount;
  for (let c = 1; c <= colCount; c++) {
    const top = text(ws.getCell(1, c).value);
    const mid = text(ws.getCell(2, c).value);
    const low = text(ws.getCell(3, c).value);
    if (!top) { specs.push(null); continue; }
    if ([...SIMPLE_BEFORE, ...SIMPLE_AFTER].some(f => f.toLowerCase() === top.toLowerCase())) {
      const field = [...SIMPLE_BEFORE, ...SIMPLE_AFTER].find(f => f.toLowerCase() === top.toLowerCase())!;
      specs.push({ kind: 'simple', field });
      continue;
    }
    const product = byName.get(top.toLowerCase());
    if (!product) { specs.push(null); continue; }
    const part = low.toLowerCase();
    if (mid.toLowerCase() === 'total') {
      specs.push(part.startsWith('q') ? { kind: 'total', productId: product.id, part: 'quantity' } : null);
      continue;
    }
    const partKey: 'quantity' | 'price' | null = part.startsWith('q') ? 'quantity' : part.startsWith('p') || part.startsWith('r') ? 'price' : null;
    if (!partKey) { specs.push(null); continue; }
    if (!mid || mid.toLowerCase() === top.toLowerCase()) {
      specs.push({ kind: 'line', productId: product.id, variantId: SINGLE_VARIANT_KEY, part: partKey });
    } else {
      const variant = product.variants.find(v => v.name.toLowerCase() === mid.toLowerCase());
      specs.push(variant ? { kind: 'line', productId: product.id, variantId: variant.id, part: partKey } : null);
    }
  }

  const records: InvoiceRecord[] = [];
  const lastRow = ws.actualRowCount || ws.rowCount;
  for (let r = HEADER_ROWS + 1; r <= lastRow; r++) {
    const row = ws.getRow(r);
    const inv: InvoiceRecord = {
      year, month, invoiceNumber: '', date: '', partyName: '', items: {},
      debitAmount: 0, debitOverride: false, credit: 0, discount: 0, balance: 0
    };
    let hasData = false;
    specs.forEach((spec, i) => {
      if (!spec) return;
      const value = row.getCell(i + 1).value;
      if (spec.kind === 'simple') {
        switch (spec.field) {
          case 'Invoice Number': inv.invoiceNumber = text(value); break;
          case 'Date': inv.date = toIsoDate(value); break;
          case 'Party Name': inv.partyName = text(value); break;
          case 'Debit Amount': inv.debitAmount = num(value); break;
          case 'Deposited-Credit': inv.credit = num(value); break;
          case 'Discount': inv.discount = num(value); break;
          case 'Balance': inv.balance = num(value); break;
        }
      } else if (spec.kind === 'line') {
        const n = num(value);
        if (!n) return;
        const lines = (inv.items[spec.productId] ??= {});
        const line = (lines[spec.variantId] ??= { quantity: 0, price: 0 });
        line[spec.part] = n;
        hasData = true;
      }
    });
    if (!inv.invoiceNumber || inv.invoiceNumber.toUpperCase() === TOTAL_LABEL) {
      if (!inv.invoiceNumber && !inv.date && !inv.partyName && !hasData) continue;
      if (inv.invoiceNumber.toUpperCase() === TOTAL_LABEL) continue;
    }
    const computed = computedDebit(inv, products);
    inv.debitOverride = Math.abs(computed - inv.debitAmount) > 0.005;
    records.push(inv);
  }
  return records;
}

function writeHeader(ws: ExcelJS.Worksheet, layout: Layout, products: Product[]): void {
  const productById = new Map(products.map(p => [p.id, p]));
  const fillTop: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
  const fillMid: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2E75B6' } };
  const fillLow: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDDEBF7' } };
  const white = { bold: true, color: { argb: 'FFFFFFFF' } };
  const dark = { bold: true, color: { argb: 'FF1F4E78' } };
  const center: Partial<ExcelJS.Alignment> = { horizontal: 'center', vertical: 'middle', wrapText: true };

  let c = 1;
  while (c <= layout.columns.length) {
    const spec = layout.columns[c - 1];
    if (spec.kind === 'simple') {
      ws.mergeCells(1, c, HEADER_ROWS, c);
      const cell = ws.getCell(1, c);
      cell.value = spec.field;
      cell.fill = fillTop; cell.font = white; cell.alignment = center;
      ws.getColumn(c).width = spec.field === 'Party Name' ? 28 : spec.field === 'Invoice Number' ? 16 : 14;
      c++;
      continue;
    }
    const product = productById.get(spec.productId)!;
    const span = product.variants.length ? product.variants.length * 2 + 2 : 2;
    ws.mergeCells(1, c, 1, c + span - 1);
    const pCell = ws.getCell(1, c);
    pCell.value = product.name;
    pCell.fill = fillTop; pCell.font = white; pCell.alignment = center;

    if (product.variants.length) {
      let vc = c;
      for (const v of product.variants) {
        ws.mergeCells(2, vc, 2, vc + 1);
        const vCell = ws.getCell(2, vc);
        vCell.value = v.name;
        vCell.fill = fillMid; vCell.font = white; vCell.alignment = center;
        setLow(ws, vc, 'Quantity', fillLow, dark, center);
        setLow(ws, vc + 1, 'Price', fillLow, dark, center);
        vc += 2;
      }
      ws.mergeCells(2, vc, 2, vc + 1);
      const tCell = ws.getCell(2, vc);
      tCell.value = 'Total';
      tCell.fill = fillMid; tCell.font = white; tCell.alignment = center;
      setLow(ws, vc, 'Quantity', fillLow, dark, center);
      setLow(ws, vc + 1, 'Amount', fillLow, dark, center);
    } else {
      ws.mergeCells(2, c, 2, c + 1);
      const vCell = ws.getCell(2, c);
      vCell.value = product.name;
      vCell.fill = fillMid; vCell.font = white; vCell.alignment = center;
      setLow(ws, c, 'Quantity', fillLow, dark, center);
      setLow(ws, c + 1, 'Price', fillLow, dark, center);
    }
    for (let i = c; i < c + span; i++) ws.getColumn(i).width = 11;
    c += span;
  }
  for (let r = 1; r <= HEADER_ROWS; r++) ws.getRow(r).height = 20;
}

function setLow(ws: ExcelJS.Worksheet, col: number, label: string, fill: ExcelJS.Fill, font: Partial<ExcelJS.Font>, alignment: Partial<ExcelJS.Alignment>): void {
  const cell = ws.getCell(HEADER_ROWS, col);
  cell.value = label;
  cell.fill = fill; cell.font = font; cell.alignment = alignment;
}

function writeInvoiceRow(ws: ExcelJS.Worksheet, layout: Layout, products: Product[], inv: InvoiceRecord): void {
  const row = ws.addRow([]);
  for (const spec of layout.columns) {
    const col = layout.index.get(columnKey(spec))!;
    const cell = row.getCell(col);
    if (spec.kind === 'simple') {
      switch (spec.field) {
        case 'Invoice Number': cell.value = /^\d+$/.test(inv.invoiceNumber) ? Number(inv.invoiceNumber) : inv.invoiceNumber; break;
        case 'Date': cell.value = fromIsoDate(inv.date); cell.numFmt = 'dd-mm-yyyy'; break;
        case 'Party Name': cell.value = inv.partyName; break;
        case 'Debit Amount': cell.value = inv.debitAmount; cell.numFmt = '#,##0.00'; break;
        case 'Deposited-Credit': cell.value = inv.credit || 0; cell.numFmt = '#,##0.00'; break;
        case 'Discount': cell.value = inv.discount || 0; cell.numFmt = '#,##0.00'; break;
        case 'Balance': cell.value = inv.balance; cell.numFmt = '#,##0.00'; cell.font = { bold: true }; break;
      }
    } else if (spec.kind === 'line') {
      const line: LineItem | undefined = inv.items[spec.productId]?.[spec.variantId];
      const v = line ? line[spec.part] : 0;
      cell.value = v || null;
      cell.numFmt = spec.part === 'price' ? '#,##0.00' : '#,##0.##';
    } else {
      const product = products.find(p => p.id === spec.productId)!;
      const totals = productTotals(inv, product);
      cell.value = spec.part === 'quantity' ? totals.quantity || null : totals.amount || null;
      cell.numFmt = spec.part === 'amount' ? '#,##0.00' : '#,##0.##';
      cell.font = { italic: true };
    }
  }
}

function writeTotalsRow(ws: ExcelJS.Worksheet, layout: Layout, dataRows: number): void {
  const first = HEADER_ROWS + 1;
  const last = HEADER_ROWS + Math.max(dataRows, 1);
  const row = ws.addRow([]);
  const fill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } };
  for (const spec of layout.columns) {
    const col = layout.index.get(columnKey(spec))!;
    const cell = row.getCell(col);
    cell.fill = fill;
    cell.font = { bold: true };
    if (spec.kind === 'simple' && spec.field === 'Invoice Number') {
      cell.value = TOTAL_LABEL;
    } else if (spec.kind === 'simple' && (spec.field === 'Date' || spec.field === 'Party Name' || spec.field === 'Balance')) {
      cell.value = null;
    } else if (spec.kind === 'line' && spec.part === 'price') {
      cell.value = null;
    } else {
      const letter = ws.getColumn(col).letter;
      cell.value = { formula: `SUM(${letter}${first}:${letter}${last})`, result: 0 } as ExcelJS.CellFormulaValue;
      cell.numFmt = spec.kind === 'line' || (spec.kind === 'total' && spec.part === 'quantity') ? '#,##0.##' : '#,##0.00';
    }
  }
}

function text(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map(t => t.text).join('');
    if ('result' in v) return text(v.result as ExcelJS.CellValue);
    if ('text' in v) return String(v.text);
    return '';
  }
  return String(v).trim();
}

function num(v: ExcelJS.CellValue): number {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return round2(v);
  if (typeof v === 'object' && 'result' in v) return num(v.result as ExcelJS.CellValue);
  const n = Number(String(v).replace(/[,₹\s]/g, ''));
  return Number.isNaN(n) ? 0 : round2(n);
}

function toIsoDate(v: ExcelJS.CellValue): string {
  if (v instanceof Date) return isoLocal(v);
  if (typeof v === 'number') {
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    return d.toISOString().slice(0, 10);
  }
  const s = text(v);
  if (!s) return '';
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? '' : isoLocal(d);
}

function isoLocal(d: Date): string {
  // ExcelJS reads dates as UTC midnight; use UTC parts to avoid timezone drift
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function fromIsoDate(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return null;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

export { lineAmount };
