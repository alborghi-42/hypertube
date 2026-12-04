import { HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { isPlatformBrowser } from '@angular/common';
import { PLATFORM_ID, inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';

import { AuthService } from './auth.service';

const API_URL = /^(\.?\/)?api\//;
const AUTH_URL = /^(\.?\/)?api\/auth\//;

/**
 * Sends the session cookie with every API call and handles expired sessions.
 * The CSRF header (X-XSRF-TOKEN from the XSRF-TOKEN cookie) is added by HttpClient's
 * built-in XSRF interceptor, configured in app.config.ts, for every mutating request.
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!API_URL.test(req.url)) {
    return next(req);
  }
  const auth = inject(AuthService);
  const router = inject(Router);
  // The SSR render carries no session cookie, so a guarded page's API calls answer 401
  // there. Redirecting on the server would turn every reload of such a page into a 302
  // to /login; the browser re-runs the request with the cookie and decides.
  const browser = isPlatformBrowser(inject(PLATFORM_ID));
  return next(req.clone({ withCredentials: true })).pipe(
    catchError((error: unknown) => {
      if (error instanceof HttpErrorResponse && browser && error.status === 401 && !AUTH_URL.test(req.url)) {
        auth.markLoggedOut();
        void router.navigate(['/login'], { queryParams: { returnUrl: router.url } });
      }
      return throwError(() => error);
    }),
  );
};
