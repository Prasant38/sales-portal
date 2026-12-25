import { Component, inject } from '@angular/core';
import { FormArray, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { Product, Variant } from '../../core/models';

export interface ProductDialogData {
  mode: 'product' | 'rename-product' | 'variant' | 'edit-variant';
  product?: Product;
  variant?: Variant;
}

export type ProductDialogResult =
  | { kind: 'product'; name: string; variants: { name: string; defaultPrice?: number }[] }
  | { kind: 'rename'; name: string }
  | { kind: 'variant'; name: string; defaultPrice?: number };

@Component({
  selector: 'app-product-dialog',
  imports: [ReactiveFormsModule, MatDialogModule, MatFormFieldModule, MatInputModule, MatButtonModule, MatIconModule],
  templateUrl: './product-dialog.html',
  styles: `
    .variants { display: flex; flex-direction: column; gap: 4px; margin-top: 4px; }
    .variant-row { display: grid; grid-template-columns: 1fr 140px 40px; gap: 8px; align-items: center; }
    .hint { font-size: 13px; margin: 0 0 8px; }
    mat-form-field { width: 100%; }
  `
})
export class ProductDialog {
  private fb = inject(FormBuilder);
  private ref = inject(MatDialogRef<ProductDialog, ProductDialogResult>);
  protected data = inject<ProductDialogData>(MAT_DIALOG_DATA);

  protected form = this.fb.group({
    name: [this.initialName(), [Validators.required]],
    defaultPrice: [this.data.variant?.defaultPrice ?? null as number | null, [Validators.min(0)]],
    variants: this.fb.array(this.data.mode === 'product' ? [this.variantGroup()] : [])
  });

  protected get variants(): FormArray {
    return this.form.controls.variants;
  }

  protected get title(): string {
    switch (this.data.mode) {
      case 'product': return 'New product';
      case 'rename-product': return `Rename ${this.data.product!.name}`;
      case 'variant': return `Add variant to ${this.data.product!.name}`;
      case 'edit-variant': return `Edit ${this.data.variant!.name}`;
    }
  }

  protected addVariantRow(): void {
    this.variants.push(this.variantGroup());
  }

  protected removeVariantRow(i: number): void {
    this.variants.removeAt(i);
  }

  protected save(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    const name = String(v.name).trim();
    switch (this.data.mode) {
      case 'product':
        this.ref.close({
          kind: 'product', name,
          variants: v.variants
            .filter((x: any) => String(x.name ?? '').trim())
            .map((x: any) => ({ name: String(x.name).trim(), defaultPrice: x.defaultPrice != null && x.defaultPrice !== '' ? Number(x.defaultPrice) : undefined }))
        });
        break;
      case 'rename-product':
        this.ref.close({ kind: 'rename', name });
        break;
      default:
        this.ref.close({ kind: 'variant', name, defaultPrice: v.defaultPrice != null ? Number(v.defaultPrice) : undefined });
    }
  }

  private variantGroup() {
    return this.fb.group({ name: [''], defaultPrice: [null as number | null, [Validators.min(0)]] });
  }

  private initialName(): string {
    if (this.data.mode === 'rename-product') return this.data.product!.name;
    if (this.data.mode === 'edit-variant') return this.data.variant!.name;
    return '';
  }
}
