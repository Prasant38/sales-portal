import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { catchError, throwError } from 'rxjs';
import { AuthService } from './auth.service';

/** Attaches the bearer token and shows API errors in a snackbar; a 401 ends the session. */
export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const snack = inject(MatSnackBar);
  const auth = inject(AuthService);

  const token = auth.token;
  const authed = token && !req.headers.has('Authorization')
    ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } })
    : req;

  return next(authed).pipe(
    catchError((err: HttpErrorResponse) => {
      const isLoginCall = req.url.includes('/api/auth/login');
      if (err.status === 401 && !isLoginCall) {
        auth.logout('Your session has expired. Please sign in again.');
        return throwError(() => err);
      }
      const message = err.error?.message || err.message || 'Request failed';
      snack.open(message, 'Dismiss', { duration: 6000, panelClass: 'snack-error' });
      return throwError(() => err);
    })
  );
};
