import { createApp } from './app';
import { loadConfig } from './config';
import { prisma } from './db/prisma';
import { TenantResolver } from './http/tenant';
import { BackgroundTasks } from './lib/tasks';
import { LogMailer } from './mail/mailer';
import { createLogger } from './logger';

const config = loadConfig();
const logger = createLogger(config.logLevel);

const app = createApp({
  config,
  db: prisma,
  logger,
  tenants: new TenantResolver(prisma, config.tenantCacheMs),
  mailer: new LogMailer((obj, msg) => logger.info(obj, msg)),
  tasks: new BackgroundTasks(logger),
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
