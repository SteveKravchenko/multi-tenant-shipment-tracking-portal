import express, { Router } from 'express';
import { type AppDeps } from '../app';
import { apiNotFound } from '../http/errors';
import { sameOriginOnly } from '../http/security';
import { spa } from '../http/spa';
import { customerAuthRoutes } from './auth-routes';
import { publicBranding } from './branding';
import { CustomerSessions } from './session';
import { customerShipmentRoutes } from './shipments';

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

  const sessions = new CustomerSessions(deps.config);
  r.use('/api', sessions.middleware());
  r.use(customerAuthRoutes(deps, sessions));
  r.use(customerShipmentRoutes(deps));

  r.use('/api', apiNotFound);
  r.use(spa(deps.config.webDistDir, 'customer portal'));
  return r;
}
