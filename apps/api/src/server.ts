import { createApp } from './app';
import { loadConfig } from './config';
import { prisma } from './db/prisma';
import { TenantResolver } from './http/tenant';
import { BackgroundTasks } from './lib/tasks';
import { SlidingWindowLimiter } from './lib/rate-limiter';
import { LogMailer } from './mail/mailer';
import { createObjectStore } from './storage/create';
import { TmsHttpClient } from './tms/client';
import { createLogger } from './logger';
import { GoogleOidc } from './staff/google';

const config = loadConfig();
const logger = createLogger(config.logLevel);

const app = createApp({
  config,
  db: prisma,
  logger,
  tenants: new TenantResolver(prisma, config.tenantCacheMs),
  mailer: new LogMailer((obj, msg) => logger.info(obj, msg)),
  tasks: new BackgroundTasks(logger),
  tms: new TmsHttpClient({
    baseUrl: config.tms.baseUrl,
    apiKey: config.tms.apiKey,
    limiter: new SlidingWindowLimiter(config.tms.webCallsPerMinute),
    // A person is waiting: fail fast rather than queue behind retries.
    maxAttempts: 2,
    timeoutMs: 15_000,
  }),
  storage: createObjectStore(config),
  google:
    config.staff.googleClientId && config.staff.googleClientSecret
      ? new GoogleOidc({
          clientId: config.staff.googleClientId,
          clientSecret: config.staff.googleClientSecret,
          domain: config.staff.domain,
        })
      : null,
});

const server = app.listen(config.port, () => {
  logger.info({ port: config.port, baseDomain: config.baseDomain }, 'portal API listening');
});

function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  server.close(() => {
    void prisma.$disconnect().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
