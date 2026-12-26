import ExcelJS from 'exceljs';
import { Party, PartySummary } from './types';

export interface PartyExportRow extends Party {
  invoices: number;
  turnover: number;
  balance: number;
}

/** Joins the party master with the year's summary; `ids` (optional) selects and orders the rows. */
export function partyExportRows(parties: Party[], summary: PartySummary[], ids?: string[]): PartyExportRow[] {
  const byName = new Map(summary.map(s => [s.name.trim().toLowerCase(), s]));
  const rows = parties.map(p => {
    const s = byName.get(p.name.trim().toLowerCase());
    return { ...p, invoices: s?.invoices ?? 0, turnover: s?.turnover ?? 0, balance: s?.balance ?? p.openingBalance };
  });
  if (!ids) return rows;
  const byId = new Map(rows.map(r => [r.id, r]));
  return ids.map(id => byId.get(id)).filter((r): r is PartyExportRow => !!r);
}

/** Builds a formatted "Parties" workbook (one sheet) for download. */
export async function buildPartiesWorkbook(rows: PartyExportRow[], year: number): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Portal';
  const ws = wb.addWorksheet('Parties', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [
    { header: 'Party Name', key: 'name', width: 28 },
    { header: 'Address', key: 'address', width: 34 },
    { header: 'City', key: 'city', width: 16 },
    { header: 'Phone Number', key: 'phone', width: 16 },
    { header: 'Secondary Number', key: 'secondaryPhone', width: 18 },
    { header: 'Opening Balance', key: 'openingBalance', width: 16 },
    { header: `Invoices ${year}`, key: 'invoices', width: 12 },
    { header: `Sales ${year}`, key: 'turnover', width: 16 },
    { header: `Balance (end of ${year})`, key: 'balance', width: 20 }
  ];
  const header = ws.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
  header.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  header.height = 22;
  ws.autoFilter = { from: 'A1', to: 'I1' };

  for (const r of rows) {
    ws.addRow({
      name: r.name, address: r.address, city: r.city, phone: r.phone, secondaryPhone: r.secondaryPhone,
      openingBalance: r.openingBalance, invoices: r.invoices, turnover: r.turnover, balance: r.balance
    });
  }
  for (const key of ['openingBalance', 'turnover', 'balance']) ws.getColumn(key).numFmt = '#,##0.00';
  ws.getColumn('invoices').numFmt = '0';

  if (rows.length) {
    const first = 2;
    const last = rows.length + 1;
    const total = ws.addRow({ name: 'TOTAL' });
    total.font = { bold: true };
    total.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } };
    for (const key of ['openingBalance', 'invoices', 'turnover', 'balance']) {
      const letter = ws.getColumn(key).letter;
      total.getCell(key).value = { formula: `SUM(${letter}${first}:${letter}${last})`, result: 0 } as ExcelJS.CellFormulaValue;
    }
  }
  const buffer = await wb.xlsx.writeBuffer();
  return new Uint8Array(buffer as ArrayBuffer);
}
