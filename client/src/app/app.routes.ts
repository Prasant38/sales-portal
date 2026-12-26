import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/auth.guard';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
  { path: 'login', loadComponent: () => import('./features/login/login').then(m => m.LoginPage), canActivate: [guestGuard], title: 'Sign in' },
  {
    path: '',
    canActivateChild: [authGuard],
    children: [
      { path: 'dashboard', loadComponent: () => import('./features/dashboard/dashboard').then(m => m.DashboardPage), title: 'Dashboard' },
      { path: 'invoices', loadComponent: () => import('./features/invoices/invoices').then(m => m.InvoicesPage), title: 'Invoices' },
      { path: 'products', loadComponent: () => import('./features/products/products').then(m => m.ProductsPage), title: 'Products' },
      { path: 'parties', loadComponent: () => import('./features/parties/parties').then(m => m.PartiesPage), title: 'Party Details' }
    ]
  },
  { path: '**', redirectTo: 'dashboard' }
];
