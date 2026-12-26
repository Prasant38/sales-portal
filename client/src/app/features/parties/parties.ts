import { AfterViewInit, Component, ViewChild, computed, effect, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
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

@Component({
  selector: 'app-parties',
  imports: [
    MatTableModule, MatSortModule, MatPaginatorModule, MatButtonModule, MatIconModule, MatFormFieldModule, MatInputModule,
    MatProgressBarModule, MatTooltipModule, InrPipe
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
  protected dataSource = new MatTableDataSource<PartyRow>([]);
  protected loading = signal(false);
  protected parties = signal<Party[]>([]);
  protected rows = signal<PartyRow[]>([]);

  protected readonly totals = computed(() => ({
    count: this.rows().length,
    opening: this.rows().reduce((s, r) => s + (r.openingBalance || 0), 0),
    balance: this.rows().reduce((s, r) => s + r.balance, 0)
  }));

  constructor() {
    this.dataSource.filterPredicate = (row, filter) =>
      [row.name, row.address, row.city, row.phone, row.secondaryPhone].join(' ').toLowerCase().includes(filter);
    effect(() => {
      this.years.selected();
      this.reload();
    });
  }

  ngAfterViewInit(): void {
    this.dataSource.sort = this.sort;
    this.dataSource.paginator = this.paginator;
  }

  protected applyFilter(value: string): void {
    this.dataSource.filter = value.trim().toLowerCase();
    this.paginator?.firstPage();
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
        this.loading.set(false);
      },
      error: () => this.loading.set(false)
    });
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

  private open(data: PartyDialogData): void {
    this.dialog.open<PartyDialog, PartyDialogData, Party | undefined>(PartyDialog, { data, width: '560px', maxWidth: '95vw' })
      .afterClosed().subscribe(saved => {
        if (!saved) return;
        this.snack.open(`Party "${saved.name}" saved`, undefined, { duration: 3000 });
        this.reload();
      });
  }
}

