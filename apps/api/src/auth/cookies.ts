import { type CookieOptions } from 'express';

/**
 * Session cookies are host-only: they never carry a Domain attribute, so a session set on
 * acme.<base> is never sent to globex.<base> or to the parent domain. In production the
 * `__Host-` prefix makes browsers enforce that (and Secure, and Path=/) themselves.
 */
export function cookieName(base: string, secure: boolean): string {
  return secure ? `__Host-${base}` : base;
}

export function sessionCookieOptions(secure: boolean, maxAgeMs: number): CookieOptions {
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: maxAgeMs,
  };
}

export function clearCookieOptions(secure: boolean): CookieOptions {
  return { httpOnly: true, secure, sameSite: 'lax', path: '/' };
}
