import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { prisma } from '../src/db/prisma';
import { TenantResolver } from '../src/http/tenant';
import { BackgroundTasks } from '../src/lib/tasks';
import { MemoryMailer } from '../src/mail/mailer';
import { MemoryObjectStore } from '../src/storage/object-store';
import { FakeGoogle } from './fake-google';
import { FakeTms } from './fake-tms';
import { createLogger } from '../src/logger';

export const TEST_BASE_DOMAIN = 'portal.test';
export const LEGACY_HOST = 'tracking.oldbroker.test';
export const STAFF_DOMAIN = 'buckeyefreight.test';

export function testConfig(env: Record<string, string> = {}) {
  return loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: process.env.DATABASE_URL ?? '',
    PORTAL_BASE_DOMAIN: TEST_BASE_DOMAIN,
    PUBLIC_URL_SCHEME: 'https',
    COOKIE_SECURE: 'true',
    TENANT_CACHE_SECONDS: '0',
    LOG_LEVEL: 'silent',
    SUPPORT_PHONE: '(614) 555-0100',
    COMPANY_NAME: 'Buckeye Freight',
    RATE_LIMIT_ENABLED: 'false',
    STAFF_GOOGLE_DOMAIN: STAFF_DOMAIN,
    STAFF_DEV_SIGN_IN: 'true',
    ...env,
  });
}

export function buildTestApp(env: Record<string, string> = {}) {
  const config = testConfig(env);
  const logger = createLogger(config.logLevel);
  const tenants = new TenantResolver(prisma, config.tenantCacheMs);
  const mailer = new MemoryMailer();
  const tasks = new BackgroundTasks(logger);
  const tms = new FakeTms();
  const storage = new MemoryObjectStore();
  const google = new FakeGoogle();
  const deps = { config, db: prisma, logger, tenants, mailer, tasks, tms, storage, google };
  const app = createApp(deps);
  return { app, config, tenants, mailer, tasks, tms, storage, google, deps };
}

export const hostFor = (slug: string) => `${slug}.${TEST_BASE_DOMAIN}`;
export const originFor = (slug: string) => `https://${hostFor(slug)}`;
export const ADMIN_HOST = `admin.${TEST_BASE_DOMAIN}`;
export const ADMIN_ORIGIN = `https://${ADMIN_HOST}`;
