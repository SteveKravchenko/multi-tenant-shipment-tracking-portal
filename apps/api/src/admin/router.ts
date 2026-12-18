import express, { Router } from 'express';
import { type AppDeps } from '../app';
import { apiNotFound } from '../http/errors';
import { sameOriginOnly } from '../http/security';
import { spa } from '../http/spa';
import { staffAuthRoutes } from '../staff/auth-routes';
import { requireStaff, StaffSessions } from '../staff/session';
import { adminAccountRoutes } from './accounts';
import { adminAlertRoutes } from './alerts';
import { adminCodeRoutes } from './codes';
import { adminUserRoutes } from './users';

/** Everything served on admin.<base>. Customer routes are never mounted here. */
export function adminApp(deps: AppDeps): Router {
  const r = Router();
  const sessions = new StaffSessions(deps.db, deps.config);
  r.use('/api', express.json({ limit: '100kb' }));
  r.use('/api', sameOriginOnly(deps.config.originForHost));
  r.use('/api', sessions.middleware());
  r.use(staffAuthRoutes(deps, sessions));
  // Everything below needs a staff session.
  r.use('/api', requireStaff);
  r.use(adminAccountRoutes(deps));
  r.use(adminCodeRoutes(deps));
  r.use(adminUserRoutes(deps));
  r.use(adminAlertRoutes(deps));
  r.use('/api', apiNotFound);
  r.use(spa(deps.config.adminDistDir, 'admin dashboard'));
  return r;
}
