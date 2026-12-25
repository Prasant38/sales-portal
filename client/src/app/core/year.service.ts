import { Injectable, inject, signal } from '@angular/core';
import { ApiService } from './api.service';

/** Shared "selected year" state used by every page. */
@Injectable({ providedIn: 'root' })
export class YearService {
  private api = inject(ApiService);

  readonly years = signal<number[]>([new Date().getFullYear()]);
  readonly selected = signal<number>(new Date().getFullYear());

  refresh(): void {
    this.api.getYears().subscribe(years => {
      const current = new Date().getFullYear();
      const all = Array.from(new Set([...years, current])).sort((a, b) => a - b);
      this.years.set(all);
      if (!all.includes(this.selected())) this.selected.set(current);
    });
  }

  select(year: number): void {
    this.selected.set(year);
  }
}
