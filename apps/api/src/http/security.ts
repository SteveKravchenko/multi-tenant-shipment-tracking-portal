import { type RequestHandler } from 'express';
import helmet from 'helmet';
import { forbidden } from './errors';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Refuses state-changing requests sent from any other origin, including sibling portals.
 * All portals share the parent domain, so SameSite cookies alone do not stop a request from
 * acme.<base> to globex.<base>; the exact Origin check does.
 *
 * Requests without Origin and Sec-Fetch-Site come from non-browser clients, which carry no
 * ambient cookies, so they cannot be cross-site request forgeries.
 */
export function sameOriginOnly(originForHost: (host: string) => string): RequestHandler {
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    const expected = originForHost(String(req.headers.host ?? '').toLowerCase());
    const origin = req.headers.origin;
    if (origin !== undefined && origin.toLowerCase() !== expected) {
      return next(forbidden('Cross-origin request refused.'));
    }
    const site = req.headers['sec-fetch-site'];
    if (origin === undefined && site !== undefined && site !== 'same-origin' && site !== 'none') {
      return next(forbidden('Cross-origin request refused.'));
    }
    next();
  };
}

/** Security headers for the single-page apps and the API. */
export function securityHeaders(isProduction: boolean): RequestHandler {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': ["'self'", 'data:'],
        'font-src': ["'self'"],
        'connect-src': ["'self'"],
        'object-src': ["'none'"],
        'base-uri': ["'none'"],
        'form-action': ["'self'", 'https://accounts.google.com'],
        'frame-ancestors': ["'none'"],
        ...(isProduction ? { 'upgrade-insecure-requests': [] } : {}),
      },
    },
    strictTransportSecurity: isProduction ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    referrerPolicy: { policy: 'same-origin' },
    crossOriginResourcePolicy: { policy: 'same-origin' },
  });
}
