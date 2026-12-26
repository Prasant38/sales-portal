import { AfterViewInit, Component, ViewChild, computed, effect, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatPaginator, MatPaginatorModule } from '@angular/material/paginator';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatSort, MatSortModule } from '@angular/material/sort';
import { MatTableDataSource, MatTableModule } from '@angular/material/table';
import { MatTooltipModule } from '@angular/material/tooltip';
import { forkJoin } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { ConfirmDialog } from '../../core/confirm-dialog';
import { InrPipe } from '../../core/inr.pipe';
import { Party, PartySummary } from '../../core/models';
import { YearService } from '../../core/year.service';
import { PartyDialog, PartyDialogData } from './party-dialog';

/** Master record joined with this year's invoice statistics for the grid. */
export interface PartyRow extends Party {
  invoices: number;
  turnover: number;
  balance: number;
}

type TextColumn = 'name' | 'address' | 'city' | 'phone' | 'secondaryPhone';
type NumberColumn = 'openingBalance' | 'invoices' | 'turnover' | 'balance';
type FilterColumn = TextColumn | NumberColumn;

interface FilterState {
  global: string;
  columns: Partial<Record<FilterColumn, string>>;
}

const TEXT_COLUMNS: TextColumn[] = ['name', 'address', 'city', 'phone', 'secondaryPhone'];
const NUMBER_COLUMNS: NumberColumn[] = ['openingBalance', 'invoices', 'turnover', 'balance'];

@Component({
  selector: 'app-parties',
  imports: [
    MatTableModule, MatSortModule, MatPaginatorModule, MatButtonModule, MatIconModule, MatFormFieldModule, MatInputModule,
    MatMenuModule, MatProgressBarModule, MatTooltipModule, InrPipe
  ],
  templateUrl: './parties.html',
  styleUrl: './parties.scss'
})
export class PartiesPage implements AfterViewInit {
  private api = inject(ApiService);
  private dialog = inject(MatDialog);
  private snack = inject(MatSnackBar);
  protected years = inject(YearService);

  @ViewChild(MatSort) sort!: MatSort;
  @ViewChild(MatPaginator) paginator!: MatPaginator;

  protected readonly columns = ['name', 'address', 'city', 'phone', 'secondaryPhone', 'openingBalance', 'invoices', 'turnover', 'balance', 'actions'];
  protected readonly filterColumns = this.columns.map(c => 'f-' + c);
  protected dataSource = new MatTableDataSource<PartyRow>([]);
  protected loading = signal(false);
  protected exporting = signal(false);
  protected parties = signal<Party[]>([]);
  protected rows = signal<PartyRow[]>([]);
  protected filter = signal<FilterState>({ global: '', columns: {} });
  /** Rows after filtering, kept in a signal so the summary bar reflects the filter. */
  protected visible = signal<PartyRow[]>([]);

  protected readonly activeFilters = computed(() => Object.values(this.filter().columns).filter(v => v?.trim()).length + (this.filter().global.trim() ? 1 : 0));

  protected readonly totals = computed(() => ({
    count: this.visible().length,
    total: this.rows().length,
    opening: this.visible().reduce((s, r) => s + (r.openingBalance || 0), 0),
    balance: this.visible().reduce((s, r) => s + r.balance, 0)
  }));

  constructor() {
    this.dataSource.filterPredicate = (row, raw) => matchesFilter(row, JSON.parse(raw) as FilterState);
    this.dataSource.connect().subscribe(() => this.visible.set(this.dataSource.filteredData));
    effect(() => {
      this.years.selected();
      this.reload();
    });
  }

  ngAfterViewInit(): void {
    this.dataSource.sort = this.sort;
    this.dataSource.paginator = this.paginator;
  }

  protected setGlobalFilter(value: string): void {
    this.filter.update(f => ({ ...f, global: value }));
    this.applyFilter();
  }

  protected setColumnFilter(column: string, value: string): void {
    this.filter.update(f => ({ ...f, columns: { ...f.columns, [column]: value } }));
    this.applyFilter();
  }

  protected columnFilter(column: string): string {
    return this.filter().columns[column as FilterColumn] ?? '';
  }

  protected clearFilters(): void {
    this.filter.set({ global: '', columns: {} });
    this.applyFilter();
  }

  protected isNumberColumn(column: string): boolean {
    return (NUMBER_COLUMNS as string[]).includes(column);
  }

  protected reload(): void {
    const year = this.years.selected();
    this.loading.set(true);
    forkJoin({ parties: this.api.getParties(), summary: this.api.getPartySummary(year) }).subscribe({
      next: ({ parties, summary }) => {
        const byName = new Map(summary.map(s => [s.name.trim().toLowerCase(), s]));
        const rows = parties.map(p => {
          const s: PartySummary | undefined = byName.get(p.name.trim().toLowerCase());
          return { ...p, invoices: s?.invoices ?? 0, turnover: s?.turnover ?? 0, balance: s?.balance ?? p.openingBalance };
        });
        this.parties.set(parties);
        this.rows.set(rows);
        this.dataSource.data = rows;
        this.applyFilter();
        this.loading.set(false);
      },
      error: () => this.loading.set(false)
    });
  }

  /** Rows as currently shown: filtered, in the current sort order. */
  private exportRows(): PartyRow[] {
    return this.dataSource.sortData(this.dataSource.filteredData, this.dataSource.sort ?? this.sort);
  }

  protected exportExcel(): void {
    const rows = this.exportRows();
    this.exporting.set(true);
    this.api.exportParties(this.years.selected(), rows.map(r => r.id)).subscribe({
      next: blob => { download(blob, `Parties-${this.years.selected()}.xlsx`); this.exporting.set(false); },
      error: () => this.exporting.set(false)
    });
  }

  protected exportCsv(): void {
    const year = this.years.selected();
    const header = ['Party Name', 'Address', 'City', 'Phone Number', 'Secondary Number', 'Opening Balance', `Invoices ${year}`, `Sales ${year}`, `Balance (end of ${year})`];
    const lines = this.exportRows().map(r =>
      [r.name, r.address, r.city, r.phone, r.secondaryPhone, r.openingBalance, r.invoices, r.turnover, r.balance].map(csvCell).join(',')
    );
    const csv = '\uFEFF' + [header.map(csvCell).join(','), ...lines].join('\r\n');
    download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `Parties-${year}.csv`);
  }

  protected add(): void {
    this.open({ parties: this.parties() });
  }

  protected edit(party: Party): void {
    this.open({ parties: this.parties(), party });
  }

  protected remove(row: PartyRow): void {
    const extra = row.invoices ? ` ${row.name} has ${row.invoices} invoice(s) in ${this.years.selected()}; those invoices are kept, only the master record is removed.` : '';
    this.dialog.open(ConfirmDialog, {
      data: { title: 'Delete party', message: `Delete "${row.name}" from the party list?${extra}`, confirm: 'Delete' }
    }).afterClosed().subscribe(ok => {
      if (!ok) return;
      this.api.deleteParty(row.id).subscribe(() => {
        this.snack.open(`Party "${row.name}" deleted`, undefined, { duration: 3000 });
        this.reload();
      });
    });
  }

  private applyFilter(): void {
    // MatTableDataSource only accepts a string filter; serialise the whole state
    this.dataSource.filter = JSON.stringify(this.filter());
    this.paginator?.firstPage();
  }

  private open(data: PartyDialogData): void {
    this.dialog.open<PartyDialog, PartyDialogData, Party | undefined>(PartyDialog, { data, width: '560px', maxWidth: '95vw' })
      .afterClosed().subscribe(saved => {
        if (!saved) return;
        this.snack.open(`Party "${saved.name}" saved`, undefined, { duration: 3000 });
        this.reload();
      });
  }
}

function matchesFilter(row: PartyRow, filter: FilterState): boolean {
  const global = filter.global.trim().toLowerCase();
  if (global && !TEXT_COLUMNS.some(c => String(row[c] ?? '').toLowerCase().includes(global))) return false;
  for (const c of TEXT_COLUMNS) {
    const q = filter.columns[c]?.trim().toLowerCase();
    if (q && !String(row[c] ?? '').toLowerCase().includes(q)) return false;
  }
  for (const c of NUMBER_COLUMNS) {
    const q = filter.columns[c]?.trim();
    if (q && !matchesNumber(row[c] ?? 0, q)) return false;
  }
  return true;
}

/** Supports "> 100", ">=100", "<500", "=0", "100-500" (range) or a plain number (substring match on the value). */
function matchesNumber(value: number, query: string): boolean {
  const q = query.replace(/[,₹\s]/g, '');
  const range = /^(-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)$/.exec(q);
  if (range) return value >= Number(range[1]) && value <= Number(range[2]);
  const cmp = /^(>=|<=|>|<|=|!=)(-?\d+(?:\.\d+)?)$/.exec(q);
  if (cmp) {
    const n = Number(cmp[2]);
    switch (cmp[1]) {
      case '>': return value > n;
      case '>=': return value >= n;
      case '<': return value < n;
      case '<=': return value <= n;
      case '=': return value === n;
      case '!=': return value !== n;
    }
  }
  return String(value).includes(q);
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
