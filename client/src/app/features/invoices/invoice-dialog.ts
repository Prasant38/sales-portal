import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ApiService } from '../../core/api.service';
import { InrPipe } from '../../core/inr.pipe';
import { Invoice, InvoiceRecord, Party, PartySummary, Product, SINGLE_VARIANT_KEY, lineAmount } from '../../core/models';

export interface InvoiceDialogData {
  products: Product[];
  /** Balances as of the selected year (master parties + names found on invoices) */
  parties: PartySummary[];
  /** Party master records (name, city, opening balance, ...) */
  partyMaster: Party[];
  year: number;
  invoice?: InvoiceRecord;
}

@Component({
  selector: 'app-invoice-dialog',
  imports: [
    ReactiveFormsModule, MatDialogModule, MatFormFieldModule, MatInputModule, MatDatepickerModule, MatAutocompleteModule,
    MatButtonModule, MatIconModule, MatCheckboxModule, MatTooltipModule, InrPipe, DecimalPipe
  ],
  templateUrl: './invoice-dialog.html',
  styleUrl: './invoice-dialog.scss'
})
export class InvoiceDialog {
  private fb = inject(FormBuilder);
  private api = inject(ApiService);
  private ref = inject(MatDialogRef<InvoiceDialog, InvoiceRecord | undefined>);
  protected data = inject<InvoiceDialogData>(MAT_DIALOG_DATA);

  protected readonly SINGLE = SINGLE_VARIANT_KEY;
  protected readonly isEdit = !!this.data.invoice;
  protected saving = signal(false);

  protected form = this.buildForm();
  private value = toSignal(this.form.valueChanges, { initialValue: this.form.getRawValue() });

  protected readonly productTotals = computed(() => {
    const v = this.value() as any;
    const result: Record<string, { quantity: number; amount: number }> = {};
    for (const p of this.data.products) {
      const keys = this.keysOf(p);
      let quantity = 0, amount = 0;
      for (const k of keys) {
        const line = v.items?.[p.id]?.[k];
        quantity += Number(line?.quantity) || 0;
        amount += lineAmount(line);
      }
      result[p.id] = { quantity: Math.round(quantity * 100) / 100, amount: Math.round(amount * 100) / 100 };
    }
    return result;
  });

  protected readonly computedDebit = computed(() =>
    Math.round(Object.values(this.productTotals()).reduce((s, t) => s + t.amount, 0) * 100) / 100
  );

  protected readonly effectiveDebit = computed(() => {
    const v = this.value() as any;
    return v.debitOverride ? Number(v.debitAmount) || 0 : this.computedDebit();
  });

  protected readonly partyBalance = computed(() => {
    const name = String((this.value() as any).partyName ?? '').trim().toLowerCase();
    return this.data.parties.find(p => p.name.trim().toLowerCase() === name)?.balance ?? 0;
  });

  /** Party balance before this invoice: for edits, derived from the stored balance of the invoice itself. */
  protected readonly previousBalance = computed(() => {
    if (!this.isEdit) return this.partyBalance();
    const inv = this.data.invoice!;
    return Math.round((inv.balance - inv.debitAmount + inv.credit + inv.discount) * 100) / 100;
  });

  protected readonly projectedBalance = computed(() => {
    const v = this.value() as any;
    return Math.round((this.previousBalance() + this.effectiveDebit() - (Number(v.credit) || 0) - (Number(v.discount) || 0)) * 100) / 100;
  });

  constructor() {
    // Keep the Debit Amount field showing the computed value while it is not overridden
    effect(() => {
      const debit = this.computedDebit();
      if (!this.form.controls.debitOverride.value) {
        this.form.controls.debitAmount.setValue(debit, { emitEvent: false });
      }
    });
  }

  protected variantName(product: Product, key: string): string {
    return product.variants.find(v => v.id === key)?.name ?? key;
  }

  /** Master parties (with this year's balance) matching what has been typed; all of them when empty. */
  protected readonly filteredParties = computed(() => {
    const q = String((this.value() as any).partyName ?? '').trim().toLowerCase();
    return this.partyOptions
      .filter(p => !q || p.name.toLowerCase().includes(q) || p.city.toLowerCase().includes(q))
      .slice(0, 50);
  });

  protected readonly isKnownParty = computed(() => {
    const name = String((this.value() as any).partyName ?? '').trim().toLowerCase();
    return !name || this.partyOptions.some(p => p.name.toLowerCase() === name);
  });

  private get partyOptions(): { name: string; city: string; balance: number }[] {
    const balances = new Map(this.data.parties.map(p => [p.name.trim().toLowerCase(), p.balance]));
    const options = this.data.partyMaster.map(p => ({ name: p.name, city: p.city, balance: balances.get(p.name.trim().toLowerCase()) ?? p.openingBalance }));
    // Names that only exist on invoices (not in the master list yet) are still offered
    for (const s of this.data.parties) {
      if (!options.some(o => o.name.trim().toLowerCase() === s.name.trim().toLowerCase())) options.push({ name: s.name, city: '', balance: s.balance });
    }
    return options.sort((a, b) => a.name.localeCompare(b.name));
  }

  protected keysOf(product: Product): string[] {
    return product.variants.length ? product.variants.map(v => v.id) : [SINGLE_VARIANT_KEY];
  }

  protected lineGroup(productId: string, key: string): FormGroup {
    return (this.form.get(['items', productId, key]) as FormGroup);
  }

  protected amountOf(productId: string, key: string): number {
    const line = (this.value() as any).items?.[productId]?.[key];
    return lineAmount(line);
  }

  protected toggleOverride(checked: boolean): void {
    this.form.patchValue({ debitOverride: checked, debitAmount: this.computedDebit() });
  }

  protected save(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue() as any;
    const date: Date = v.date instanceof Date ? v.date : new Date(v.date);
    const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const payload: Invoice = {
      invoiceNumber: String(v.invoiceNumber).trim(),
      date: iso,
      partyName: String(v.partyName).trim(),
      items: v.items,
      debitOverride: !!v.debitOverride,
      debitAmount: v.debitOverride ? Number(v.debitAmount) || 0 : this.computedDebit(),
      credit: Number(v.credit) || 0,
      discount: Number(v.discount) || 0,
      balance: 0
    };
    this.saving.set(true);
    const req = this.isEdit
      ? this.api.updateInvoice(this.data.invoice!.year, this.data.invoice!.invoiceNumber, payload)
      : this.api.createInvoice(payload);
    req.subscribe({
      next: saved => this.ref.close(saved),
      error: () => this.saving.set(false)
    });
  }

  private buildForm() {
    const inv = this.data.invoice;
    const items: Record<string, FormGroup> = {};
    for (const p of this.data.products) {
      const lines: Record<string, FormGroup> = {};
      for (const key of this.keysOf(p)) {
        const existing = inv?.items?.[p.id]?.[key];
        const variant = p.variants.find(v => v.id === key);
        lines[key] = this.fb.group({
          quantity: [existing?.quantity ?? null, [Validators.min(0)]],
          price: [existing?.price ?? variant?.defaultPrice ?? null, [Validators.min(0)]]
        });
      }
      items[p.id] = this.fb.group(lines);
    }
    const defaultDate = inv ? new Date(inv.date + 'T00:00:00') : this.defaultDate();
    return this.fb.group({
      invoiceNumber: [inv?.invoiceNumber ?? '', [Validators.required]],
      date: [defaultDate, [Validators.required]],
      partyName: [inv?.partyName ?? '', [Validators.required]],
      items: this.fb.group(items),
      debitOverride: [inv?.debitOverride ?? false],
      debitAmount: [inv?.debitAmount ?? 0, [Validators.min(0)]],
      credit: [inv?.credit ?? 0, [Validators.min(0)]],
      discount: [inv?.discount ?? 0, [Validators.min(0)]]
    });
  }

  /** Today when working in the current year, otherwise 1 Jan of the selected year. */
  private defaultDate(): Date {
    const today = new Date();
    return today.getFullYear() === this.data.year ? today : new Date(this.data.year, 0, 1);
  }
}
