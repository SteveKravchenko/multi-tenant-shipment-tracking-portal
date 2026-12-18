import { PrismaClient } from '@prisma/client';

/**
 * The application's own connection. It owns the tables, so row-level security does not
 * apply to it. Use it only for work that is cross-tenant by nature: tenant resolution, the
 * sync job, alert dispatch and the staff admin dashboard.
 *
 * Customer requests must use `withTenant()` from ./tenant instead.
 */
export const prisma = new PrismaClient({
  log:
    process.env.PRISMA_LOG_QUERIES === '1'
      ? ['query', 'warn', 'error']
      : process.env.NODE_ENV === 'test'
        ? []
        : ['warn', 'error'],
});

export type Db = typeof prisma;
