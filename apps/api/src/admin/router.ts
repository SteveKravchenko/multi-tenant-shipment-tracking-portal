import express, { Router } from 'express';
import { type AppDeps } from '../app';
import { apiNotFound } from '../http/errors';
import { sameOriginOnly } from '../http/security';
import { spa } from '../http/spa';

/** Everything served on admin.<base>. Customer routes are never mounted here. */
export function adminApp(deps: AppDeps): Router {
  const r = Router();
  r.use('/api', express.json({ limit: '100kb' }));
  r.use('/api', sameOriginOnly(deps.config.originForHost));
  r.use('/api', apiNotFound);
  r.use(spa(deps.config.adminDistDir, 'admin dashboard'));
  return r;
}
