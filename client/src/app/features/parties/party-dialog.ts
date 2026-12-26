import { Component, inject, signal } from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { ApiService } from '../../core/api.service';
import { Party } from '../../core/models';

export interface PartyDialogData {
  parties: Party[];
  party?: Party;
}

@Component({
  selector: 'app-party-dialog',
  imports: [ReactiveFormsModule, MatDialogModule, MatFormFieldModule, MatInputModule, MatButtonModule, MatIconModule],
  templateUrl: './party-dialog.html',
  styles: `
    .form { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 12px; padding-top: 8px; }
    .full { grid-column: 1 / -1; }
    mat-form-field { width: 100%; }
    @media (max-width: 600px) { .form { grid-template-columns: 1fr; } }
  `
})
export class PartyDialog {
  private fb = inject(FormBuilder);
  private api = inject(ApiService);
  private ref = inject(MatDialogRef<PartyDialog, Party | undefined>);
  protected data = inject<PartyDialogData>(MAT_DIALOG_DATA);

  protected readonly isEdit = !!this.data.party;
  protected saving = signal(false);

  protected form = this.fb.nonNullable.group({
    name: [this.data.party?.name ?? '', [Validators.required, this.uniqueName()]],
    address: [this.data.party?.address ?? ''],
    city: [this.data.party?.city ?? ''],
    phone: [this.data.party?.phone ?? '', [Validators.pattern(/^[0-9+\-\s()]{6,20}$/)]],
    secondaryPhone: [this.data.party?.secondaryPhone ?? '', [Validators.pattern(/^[0-9+\-\s()]{6,20}$/)]],
    openingBalance: [this.data.party?.openingBalance ?? 0]
  });

  protected save(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const value = this.form.getRawValue();
    const payload: Partial<Party> = { ...value, openingBalance: Number(value.openingBalance) || 0 };
    this.saving.set(true);
    const req = this.isEdit ? this.api.updateParty(this.data.party!.id, payload) : this.api.createParty(payload);
    req.subscribe({
      next: saved => this.ref.close(saved),
      error: () => this.saving.set(false)
    });
  }

  private uniqueName() {
    return (control: AbstractControl): ValidationErrors | null => {
      const value = String(control.value ?? '').trim().toLowerCase();
      const clash = this.data.parties.some(p => p.id !== this.data.party?.id && p.name.trim().toLowerCase() === value);
      return clash ? { duplicate: true } : null;
    };
  }
}
