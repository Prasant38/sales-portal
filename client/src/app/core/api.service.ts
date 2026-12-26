import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from './api-base';
import { Dashboard, Invoice, InvoiceRecord, Party, PartySummary, Product } from './models';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  private base = API_URL;

  // Products
  getProducts(): Observable<Product[]> {
    return this.http.get<Product[]>(`${this.base}/products`);
  }
  addProduct(name: string, variants: { name: string; defaultPrice?: number }[]): Observable<Product> {
    return this.http.post<Product>(`${this.base}/products`, { name, variants });
  }
  renameProduct(id: string, name: string): Observable<Product> {
    return this.http.put<Product>(`${this.base}/products/${id}`, { name });
  }
  deleteProduct(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/products/${id}`);
  }
  addVariant(productId: string, name: string, defaultPrice?: number): Observable<Product> {
    return this.http.post<Product>(`${this.base}/products/${productId}/variants`, { name, defaultPrice });
  }
  updateVariant(productId: string, variantId: string, patch: { name?: string; defaultPrice?: number | null }): Observable<Product> {
    return this.http.put<Product>(`${this.base}/products/${productId}/variants/${variantId}`, patch);
  }
  deleteVariant(productId: string, variantId: string): Observable<Product> {
    return this.http.delete<Product>(`${this.base}/products/${productId}/variants/${variantId}`);
  }

  // Years / invoices
  getYears(): Observable<number[]> {
    return this.http.get<number[]>(`${this.base}/years`);
  }
  getInvoices(year: number, month?: number): Observable<InvoiceRecord[]> {
    let params = new HttpParams().set('year', year);
    if (month) params = params.set('month', month);
    return this.http.get<InvoiceRecord[]>(`${this.base}/invoices`, { params });
  }
  createInvoice(invoice: Invoice): Observable<InvoiceRecord> {
    return this.http.post<InvoiceRecord>(`${this.base}/invoices`, invoice);
  }
  updateInvoice(year: number, invoiceNumber: string, invoice: Invoice): Observable<InvoiceRecord> {
    return this.http.put<InvoiceRecord>(`${this.base}/invoices/${year}/${encodeURIComponent(invoiceNumber)}`, invoice);
  }
  deleteInvoice(year: number, invoiceNumber: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/invoices/${year}/${encodeURIComponent(invoiceNumber)}`);
  }
  getPartySummary(year: number): Observable<PartySummary[]> {
    return this.http.get<PartySummary[]>(`${this.base}/parties/summary`, { params: { year } });
  }

  exportParties(year: number, ids?: string[]): Observable<Blob> {
    return this.http.post(`${this.base}/parties/export`, { year, ids }, { responseType: 'blob' });
  }

  // Party master
  getParties(): Observable<Party[]> {
    return this.http.get<Party[]>(`${this.base}/parties`);
  }
  createParty(party: Partial<Party>): Observable<Party> {
    return this.http.post<Party>(`${this.base}/parties`, party);
  }
  updateParty(id: string, party: Partial<Party>): Observable<Party> {
    return this.http.put<Party>(`${this.base}/parties/${id}`, party);
  }
  deleteParty(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/parties/${id}`);
  }
  getDashboard(year: number): Observable<Dashboard> {
    return this.http.get<Dashboard>(`${this.base}/dashboard`, { params: { year } });
  }
  exportYear(year: number): Observable<Blob> {
    return this.http.get(`${this.base}/export/${year}`, { responseType: 'blob' });
  }
}
