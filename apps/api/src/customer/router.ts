import express, { Router } from 'express';
import { type AppDeps } from '../app';
import { LOGO_HEADERS, LOGO_TYPES } from '../branding/logo-service';
import { apiNotFound, notFound } from '../http/errors';
import { sameOriginOnly } from '../http/security';
import { spa } from '../http/spa';
import { customerAlertRoutes } from './alerts';
import { customerAuthRoutes } from './auth-routes';
import { customerDocumentLinkRoutes } from './document-links';
import { publicBranding } from './branding';
import { CustomerSessions } from './session';
import { customerShipmentRoutes } from './shipments';
import { customerTeamRoutes } from './team';

/**
 * Everything served on a customer portal host (<slug>.<base>). Mounted only after the
 * account has been resolved from the subdomain, so `req.tenant` is always set here.
 */
export function customerApp(deps: AppDeps): Router {
  const r = Router();
  r.use('/api', express.json({ limit: '100kb' }));
  r.use('/api', sameOriginOnly(deps.config.originForHost));

  r.get('/api/branding', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.json(publicBranding(req.tenant!));
  });

  // Public: the sign-in page and emails show the logo before anyone signs in.
  r.get('/api/branding/logo', async (req, res) => {
    const t = req.tenant!;
    if (!t.logoKey || !t.logoContentType || !LOGO_TYPES.has(t.logoContentType)) throw notFound();
    const logo = await deps.storage.get(t.logoKey);
    if (!logo) throw notFound();
    res.set(LOGO_HEADERS);
    res.set(
      'Cache-Control',
      req.query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
    );
    res.type(t.logoContentType).send(logo.body);
  });

  const sessions = new CustomerSessions(deps.config);
  r.use('/api', sessions.middleware());
  r.use(customerAuthRoutes(deps, sessions));
  r.use(customerShipmentRoutes(deps));
  r.use(customerTeamRoutes(deps));
  r.use(customerAlertRoutes(deps));
  r.use(customerDocumentLinkRoutes(deps));

  r.use('/api', apiNotFound);
  r.use(spa(deps.config.webDistDir, 'customer portal'));
  return r;
}
