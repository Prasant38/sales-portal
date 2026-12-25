import { DecimalPipe } from '@angular/common';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTableModule } from '@angular/material/table';
import { RouterLink } from '@angular/router';
import { ChartConfiguration, ChartData } from 'chart.js';
import { BaseChartDirective } from 'ng2-charts';
import { ApiService } from '../../core/api.service';
import { InrPipe } from '../../core/inr.pipe';
import { Dashboard } from '../../core/models';
import { YearService } from '../../core/year.service';

const PALETTE = ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd', '#8c564b', '#e377c2', '#7f7f7f', '#bcbd22', '#17becf', '#393b79', '#e6550d'];

const inr = (v: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(v);

@Component({
  selector: 'app-dashboard',
  imports: [BaseChartDirective, MatIconModule, MatButtonModule, MatTableModule, MatProgressBarModule, RouterLink, InrPipe, DecimalPipe],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.scss'
})
export class DashboardPage {
  private api = inject(ApiService);
  protected years = inject(YearService);

  protected data = signal<Dashboard | null>(null);
  protected loading = signal(true);

  constructor() {
    effect(() => {
      const year = this.years.selected();
      this.loading.set(true);
      this.api.getDashboard(year).subscribe({
        next: d => { this.data.set(d); this.loading.set(false); },
        error: () => this.loading.set(false)
      });
    });
  }

  protected readonly monthlyChart = computed<ChartData<'bar' | 'line'> | null>(() => {
    const d = this.data();
    if (!d) return null;
    return {
      labels: d.monthly.map(m => m.name),
      datasets: [
        { type: 'bar', label: 'Sales (Debit)', data: d.monthly.map(m => m.turnover), backgroundColor: '#1f77b4', borderRadius: 4 },
        { type: 'bar', label: 'Collected (Credit)', data: d.monthly.map(m => m.collected), backgroundColor: '#2ca02c', borderRadius: 4 },
        { type: 'line', label: 'Discount', data: d.monthly.map(m => m.discount), borderColor: '#ff7f0e', backgroundColor: '#ff7f0e', tension: 0.3, pointRadius: 3 }
      ]
    };
  });

  protected readonly productShare = computed<ChartData<'doughnut'> | null>(() => {
    const d = this.data();
    if (!d) return null;
    const products = d.products.filter(p => p.amount > 0);
    return {
      labels: products.map(p => p.name),
      datasets: [{ data: products.map(p => p.amount), backgroundColor: products.map((_, i) => PALETTE[i % PALETTE.length]) }]
    };
  });

  protected readonly productTrend = computed<ChartData<'line'> | null>(() => {
    const d = this.data();
    if (!d) return null;
    return {
      labels: d.monthly.map(m => m.name),
      datasets: d.products.map((p, i) => ({
        label: p.name, data: p.monthly, borderColor: PALETTE[i % PALETTE.length], backgroundColor: PALETTE[i % PALETTE.length], tension: 0.3, pointRadius: 2
      }))
    };
  });

  protected readonly variantChart = computed<ChartData<'bar'> | null>(() => {
    const d = this.data();
    if (!d) return null;
    const rows = d.products.flatMap((p, i) =>
      p.variants.map(v => ({ label: p.variants.length > 1 || v.id !== '_' ? `${p.name} Â· ${v.name}` : p.name, quantity: v.quantity, amount: v.amount, color: PALETTE[i % PALETTE.length] }))
    ).filter(r => r.quantity > 0 || r.amount > 0);
    return {
      labels: rows.map(r => r.label),
      datasets: [
        { label: 'Amount (â‚¹)', data: rows.map(r => r.amount), backgroundColor: rows.map(r => r.color), borderRadius: 4, yAxisID: 'y' },
        { label: 'Quantity', data: rows.map(r => r.quantity), backgroundColor: rows.map(r => r.color + '66'), borderRadius: 4, yAxisID: 'y1' }
      ]
    };
  });

  protected readonly partiesChart = computed<ChartData<'bar'> | null>(() => {
    const d = this.data();
    if (!d || !d.topParties.length) return null;
    return {
      labels: d.topParties.map(p => p.name),
      datasets: [
        { label: 'Sales', data: d.topParties.map(p => p.turnover), backgroundColor: '#1f77b4', borderRadius: 4 },
        { label: 'Collected', data: d.topParties.map(p => p.collected), backgroundColor: '#2ca02c', borderRadius: 4 }
      ]
    };
  });

  protected readonly invoicesChart = computed<ChartData<'bar'> | null>(() => {
    const d = this.data();
    if (!d) return null;
    return {
      labels: d.monthly.map(m => m.name),
      datasets: [{ label: 'Invoices', data: d.monthly.map(m => m.invoices), backgroundColor: '#9467bd', borderRadius: 4 }]
    };
  });

  protected readonly currencyOptions: ChartConfiguration['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { label: ctx => `${ctx.dataset.label}: ${inr(Number(ctx.raw))}` } } },
    scales: { y: { beginAtZero: true, ticks: { precision: 0, callback: v => inr(Number(v)) } } }
  };

  protected readonly doughnutOptions: ChartConfiguration<'doughnut'>['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { position: 'right' }, tooltip: { callbacks: { label: ctx => `${ctx.label}: ${inr(Number(ctx.raw))}` } } }
  };

  protected readonly variantOptions: ChartConfiguration<'bar'>['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { position: 'bottom' } },
    scales: {
      y: { beginAtZero: true, position: 'left', title: { display: true, text: 'Amount' }, ticks: { precision: 0, callback: v => inr(Number(v)) } },
      y1: { beginAtZero: true, position: 'right', grid: { drawOnChartArea: false }, title: { display: true, text: 'Quantity' } }
    }
  };

  protected readonly horizontalOptions: ChartConfiguration<'bar'>['options'] = {
    indexAxis: 'y',
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { label: ctx => `${ctx.dataset.label}: ${inr(Number(ctx.raw))}` } } },
    scales: { x: { beginAtZero: true, ticks: { precision: 0, callback: v => inr(Number(v)) } } }
  };

  protected readonly countOptions: ChartConfiguration<'bar'>['options'] = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { display: false } },
    scales: { y: { beginAtZero: true, ticks: { precision: 0 } } }
  };

  protected readonly outstandingColumns = ['name', 'invoices', 'turnover', 'collected', 'balance'];
  protected readonly recentColumns = ['invoiceNumber', 'date', 'partyName', 'debitAmount', 'credit', 'balance'];
  protected readonly productColumns = ['name', 'quantity', 'amount', 'share'];

  protected share(amount: number): number {
    const total = this.data()?.kpis.turnover || 0;
    return total ? (amount / total) * 100 : 0;
  }
}

