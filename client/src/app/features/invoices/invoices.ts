import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTableModule } from '@angular/material/table';
import { MatTabsModule } from '@angular/material/tabs';
import { MatTooltipModule } from '@angular/material/tooltip';
import { forkJoin } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { InrPipe } from '../../core/inr.pipe';
import { InvoiceRecord, MONTHS, Party, PartySummary, Product, productTotals } from '../../core/models';
import { YearService } from '../../core/year.service';
import { ConfirmDialog } from '../../core/confirm-dialog';
import { InvoiceDialog, InvoiceDialogData } from './invoice-dialog';

@Component({
  selector: 'app-invoices',
  imports: [
    MatTabsModule, MatTableModule, MatButtonModule, MatIconModule, MatFormFieldModule, MatInputModule,
    MatProgressBarModule, MatTooltipModule, InrPipe, DecimalPipe
  ],
  templateUrl: './invoices.html',
  styleUrl: './invoices.scss'
})
export class InvoicesPage {
  private api = inject(ApiService);
  private dialog = inject(MatDialog);
  private snack = inject(MatSnackBar);
  protected years = inject(YearService);

  protected readonly months = MONTHS;
  protected products = signal<Product[]>([]);
  protected parties = signal<PartySummary[]>([]);
  protected partyMaster = signal<Party[]>([]);
  protected invoices = signal<InvoiceRecord[]>([]);
  protected loading = signal(false);
  protected filter = signal('');
  /** 0 = all months, 1-12 = month */
  protected month = signal(this.initialMonth());

  protected readonly filtered = computed(() => {
    const q = this.filter().trim().toLowerCase();
    const m = this.month();
    return this.invoices()
      .filter(i => !m || i.month === m)
      .filter(i => !q || i.invoiceNumber.toLowerCase().includes(q) || i.partyName.toLowerCase().includes(q))
      .sort((a, b) => b.date.localeCompare(a.date) || b.invoiceNumber.localeCompare(a.invoiceNumber, undefined, { numeric: true }));
  });

  protected readonly summary = computed(() => {
    const rows = this.filtered();
    return {
      count: rows.length,
      debit: rows.reduce((s, r) => s + r.debitAmount, 0),
      credit: rows.reduce((s, r) => s + r.credit, 0),
      discount: rows.reduce((s, r) => s + r.discount, 0)
    };
  });

  protected readonly columns = computed(() => [
    'invoiceNumber', 'date', 'partyName',
    ...this.products().map(p => 'p:' + p.id),
    'debitAmount', 'credit', 'discount', 'balance', 'actions'
  ]);

  constructor() {
    effect(() => {
      this.years.selected();
      this.reload();
    });
  }

  protected reload(): void {
    const year = this.years.selected();
    this.loading.set(true);
    forkJoin({ products: this.api.getProducts(), invoices: this.api.getInvoices(year), parties: this.api.getPartySummary(year), partyMaster: this.api.getParties() }).subscribe({
      next: r => {
        this.products.set(r.products);
        this.invoices.set(r.invoices);
        this.parties.set(r.parties);
        this.partyMaster.set(r.partyMaster);
        this.loading.set(false);
      },
      error: () => this.loading.set(false)
    });
  }

  protected totals(inv: InvoiceRecord, product: Product) {
    return productTotals(inv, product);
  }

  protected countFor(month: number): number {
    return this.invoices().filter(i => i.month === month).length;
  }

  protected download(): void {
    const year = this.years.selected();
    this.api.exportYear(year).subscribe(blob => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${year}Data.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  protected openNew(): void {
    this.openDialog();
  }

  protected edit(inv: InvoiceRecord): void {
    this.openDialog(inv);
  }

  protected remove(inv: InvoiceRecord): void {
    this.dialog.open(ConfirmDialog, {
      data: { title: 'Delete invoice', message: `Delete invoice ${inv.invoiceNumber} for ${inv.partyName}? This removes the row from ${inv.year}Data.xlsx.`, confirm: 'Delete' }
    }).afterClosed().subscribe(ok => {
      if (!ok) return;
      this.api.deleteInvoice(inv.year, inv.invoiceNumber).subscribe(() => {
        this.snack.open(`Invoice ${inv.invoiceNumber} deleted`, undefined, { duration: 3000 });
        this.reload();
      });
    });
  }

  private openDialog(invoice?: InvoiceRecord): void {
    const data: InvoiceDialogData = { products: this.products(), parties: this.parties(), partyMaster: this.partyMaster(), year: this.years.selected(), invoice };
    this.dialog.open<InvoiceDialog, InvoiceDialogData, InvoiceRecord | undefined>(InvoiceDialog, {
      data, width: '960px', maxWidth: '96vw', maxHeight: '92vh', autoFocus: 'first-tabbable'
    }).afterClosed().subscribe(saved => {
      if (!saved) return;
      this.snack.open(`Invoice ${saved.invoiceNumber} saved to ${saved.year}Data.xlsx (${MONTHS[saved.month - 1]})`, undefined, { duration: 4000 });
      if (saved.year !== this.years.selected()) {
        this.years.refresh();
        this.years.select(saved.year);
      } else {
        this.reload();
      }
    });
  }

  private initialMonth(): number {
    const now = new Date();
    return now.getFullYear() === this.years.selected() ? now.getMonth() + 1 : 0;
  }
}

