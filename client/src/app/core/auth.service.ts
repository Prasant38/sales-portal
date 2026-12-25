import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, tap } from 'rxjs';
import { API_URL } from './api-base';

export interface AuthUser {
  username: string;
}

interface LoginResponse {
  token: string;
  user: AuthUser;
  expiresAt: number;
}

interface StoredSession extends LoginResponse {}

const STORAGE_KEY = 'portal.session';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);
  private router = inject(Router);

  private session = signal<StoredSession | null>(this.restore());

  readonly user = computed(() => this.session()?.user ?? null);
  readonly isLoggedIn = computed(() => {
    const s = this.session();
    return !!s && s.expiresAt > Date.now();
  });

  get token(): string | null {
    const s = this.session();
    return s && s.expiresAt > Date.now() ? s.token : null;
  }

  login(username: string, password: string): Observable<LoginResponse> {
    return this.http.post<LoginResponse>(`${API_URL}/auth/login`, { username, password }).pipe(
      tap(res => {
        this.session.set(res);
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(res));
      })
    );
  }

  /** Clears the session locally (and best-effort on the server) and sends the user to the login page. */
  logout(reason?: string): void {
    const token = this.token;
    this.clear();
    if (token) {
      this.http.post(`${API_URL}/auth/logout`, {}, { headers: { Authorization: `Bearer ${token}` } }).subscribe({ error: () => undefined });
    }
    // replaceUrl so the protected page is not left in history for the Back button
    this.router.navigate(['/login'], { replaceUrl: true, state: reason ? { reason } : undefined });
  }

  changePassword(currentPassword: string, newPassword: string): Observable<void> {
    return this.http.post<void>(`${API_URL}/auth/change-password`, { currentPassword, newPassword });
  }

  private clear(): void {
    this.session.set(null);
    sessionStorage.removeItem(STORAGE_KEY);
  }

  private restore(): StoredSession | null {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const s = JSON.parse(raw) as StoredSession;
      if (!s.token || !s.expiresAt || s.expiresAt <= Date.now()) {
        sessionStorage.removeItem(STORAGE_KEY);
        return null;
      }
      return s;
    } catch {
      return null;
    }
  }
}
