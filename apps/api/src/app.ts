import { randomUUID } from 'node:crypto';
import express, { type Express, type RequestHandler } from 'express';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { type Config } from './config';
import { type Db } from './db/prisma';
import { type Logger } from './logger';
import { adminApp } from './admin/router';
import { customerApp } from './customer/router';
import { errorHandler } from './http/errors';
import { classifyHost } from './http/host';
import { sendPortalNotFound } from './http/not-found-page';
import { securityHeaders } from './http/security';
import { type TenantResolver } from './http/tenant';
import { type BackgroundTasks } from './lib/tasks';
import { type Mailer } from './mail/mailer';
import { type ObjectStore } from './storage/object-store';
import { type GoogleSignIn } from './staff/google';
import { type TmsApi } from './tms/types';
import './http/types';

export interface AppDeps {
  config: Config;
  db: Db;
  logger: Logger;
  tenants: TenantResolver;
  mailer: Mailer;
  tasks: BackgroundTasks;
  /** TMS client for on-click work (documents, Check), on the web share of the call budget. */
  tms: TmsApi;
  storage: ObjectStore;
  /** Google sign-in for staff; null when not configured (development without Google). */
  google: GoogleSignIn | null;
}

export function createApp(deps: AppDeps): Express {
  const { config, logger, tenants } = deps;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxyHops);
  app.set('etag', false);

  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => String(req.headers['x-amzn-trace-id'] ?? randomUUID()),
      autoLogging: { ignore: (req) => req.url === '/healthz' },
      customProps: (req) => ({ host: req.headers.host }),
      // One compact line per request: no headers, cookies or query strings (they can hold tokens).
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          path: req.url.split('?')[0],
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    }),
  );

  // Load balancer health check. Answers on any Host (the ALB uses the instance IP).
  app.get('/healthz', (_req, res) => {
    res.json({ ok: true });
  });

  app.use(securityHeaders(config.isProduction));
  app.use(cookieParser());

  const notFoundOpts = { companyName: config.companyName, supportPhone: config.supportPhone };
  const customer = customerApp(deps);
  const admin = adminApp(deps);

  const legacyRedirect: RequestHandler = (req, res) => {
    const { targetSlug, until } = config.legacy;
    if (!targetSlug || (until && Date.now() > until.getTime())) {
      sendPortalNotFound(req, res, notFoundOpts);
      return;
    }
    // Keep the path and query so bookmarked shipment links still work.
    res.redirect(301, `${config.portalOrigin(targetSlug)}${req.originalUrl}`);
  };

  // Every request is routed by Host before anything else.
  app.use(async (req, res, next) => {
    const host = classifyHost(req.headers.host, config.baseDomain, config.legacy.hosts);
    switch (host.kind) {
      case 'admin':
        return admin(req, res, next);
      case 'tenant': {
        const tenant = await tenants.bySlug(host.slug);
        if (!tenant) return sendPortalNotFound(req, res, notFoundOpts);
        req.tenant = tenant;
        return customer(req, res, next);
      }
      case 'legacy':
        return legacyRedirect(req, res, next);
      default:
        return sendPortalNotFound(req, res, notFoundOpts);
    }
  });

  app.use(errorHandler);
  return app;
}
