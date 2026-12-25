import { Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ApiService } from '../../core/api.service';
import { ConfirmDialog } from '../../core/confirm-dialog';
import { InrPipe } from '../../core/inr.pipe';
import { Product } from '../../core/models';
import { ProductDialog, ProductDialogData, ProductDialogResult } from './product-dialog';

@Component({
  selector: 'app-products',
  imports: [MatButtonModule, MatIconModule, MatChipsModule, MatProgressBarModule, MatTooltipModule, InrPipe],
  templateUrl: './products.html',
  styleUrl: './products.scss'
})
export class ProductsPage {
  private api = inject(ApiService);
  private dialog = inject(MatDialog);
  private snack = inject(MatSnackBar);

  protected products = signal<Product[]>([]);
  protected loading = signal(true);
  protected busy = signal(false);

  constructor() {
    this.reload();
  }

  protected reload(): void {
    this.loading.set(true);
    this.api.getProducts().subscribe({
      next: p => { this.products.set(p); this.loading.set(false); },
      error: () => this.loading.set(false)
    });
  }

  protected addProduct(): void {
    this.open({ mode: 'product' }).subscribe(result => {
      if (!result || result.kind !== 'product') return;
      this.run(this.api.addProduct(result.name, result.variants), `Product "${result.name}" added – columns created in all Excel sheets`);
    });
  }

  protected renameProduct(p: Product): void {
    this.open({ mode: 'rename-product', product: p }).subscribe(result => {
      if (!result || result.kind !== 'rename') return;
      this.run(this.api.renameProduct(p.id, result.name), `Product renamed to "${result.name}"`);
    });
  }

  protected deleteProduct(p: Product): void {
    this.confirm('Delete product', `Delete "${p.name}" and remove its columns from every Excel sheet? Only possible when no invoice has data for it.`).subscribe(ok => {
      if (ok) this.run(this.api.deleteProduct(p.id), `Product "${p.name}" deleted`);
    });
  }

  protected addVariant(p: Product): void {
    this.open({ mode: 'variant', product: p }).subscribe(result => {
      if (!result || result.kind !== 'variant') return;
      this.run(this.api.addVariant(p.id, result.name, result.defaultPrice), `Variant "${result.name}" added to ${p.name}`);
    });
  }

  protected editVariant(p: Product, variantId: string): void {
    const variant = p.variants.find(v => v.id === variantId)!;
    this.open({ mode: 'edit-variant', product: p, variant }).subscribe(result => {
      if (!result || result.kind !== 'variant') return;
      this.run(this.api.updateVariant(p.id, variantId, { name: result.name, defaultPrice: result.defaultPrice ?? null }), `Variant updated`);
    });
  }

  protected deleteVariant(p: Product, variantId: string): void {
    const variant = p.variants.find(v => v.id === variantId)!;
    this.confirm('Delete variant', `Delete "${variant.name}" from ${p.name}? Only possible when no invoice has data for it.`).subscribe(ok => {
      if (ok) this.run(this.api.deleteVariant(p.id, variantId), `Variant "${variant.name}" deleted`);
    });
  }

  private open(data: ProductDialogData) {
    return this.dialog.open<ProductDialog, ProductDialogData, ProductDialogResult | undefined>(ProductDialog, { data, width: '520px', maxWidth: '95vw' }).afterClosed();
  }

  private confirm(title: string, message: string) {
    return this.dialog.open(ConfirmDialog, { data: { title, message, confirm: 'Delete' } }).afterClosed();
  }

  private run(req: { subscribe: Function }, successMessage: string): void {
    this.busy.set(true);
    req.subscribe({
      next: () => { this.snack.open(successMessage, undefined, { duration: 4000 }); this.busy.set(false); this.reload(); },
      error: () => this.busy.set(false)
    });
  }
}
