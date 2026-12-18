import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { createLogger } from '../logger';
import { pgPoolConfig } from './pg-config';

const quiet = process.env.NODE_ENV === 'test';
const log = createLogger(quiet ? 'silent' : (process.env.LOG_LEVEL ?? 'info')).child({
  component: 'db',
});

/**
 * Prisma talks to PostgreSQL through node-postgres. A connection that fails while idle in the
 * pool is dropped and replaced (during an RDS failover, for example); it is logged here
 * instead of being lost.
 */
const adapter = new PrismaPg(pgPoolConfig(process.env.DATABASE_URL), {
  onPoolError: (err) => log.warn({ err }, 'idle database connection failed'),
  onConnectionError: (err) => log.warn({ err }, 'database connection failed'),
});

/**
 * The application's own connection. It owns the tables, so row-level security does not
 * apply to it. Use it only for work that is cross-tenant by nature: tenant resolution, the
 * sync job, alert dispatch and the staff admin dashboard.
 *
 * Customer requests must use `withTenant()` from ./tenant instead.
 */
export const prisma = new PrismaClient({
  adapter,
  log:
    process.env.PRISMA_LOG_QUERIES === '1'
      ? ['query', 'warn', 'error']
      : quiet
        ? []
        : ['warn', 'error'],
});

export type Db = typeof prisma;
