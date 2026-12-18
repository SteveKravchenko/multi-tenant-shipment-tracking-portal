import { type Prisma } from '../generated/prisma/client';
import { prisma } from './prisma';

export type TenantTx = Prisma.TransactionClient;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const TENANT_ROLE = 'portal_tenant';

/**
 * Runs `fn` in a transaction that is limited, by PostgreSQL row-level security, to the rows
 * of one account. Inside the transaction the connection switches to role `portal_tenant`
 * and sets `app.account_id`; both reset automatically when the transaction ends.
 *
 * Application code still filters by account explicitly. This is the second layer: if a
 * query ever forgets its filter, it sees this account's rows only.
 */
export async function withTenant<T>(
  accountId: string,
  fn: (tx: TenantTx) => Promise<T>,
  options: { timeoutMs?: number } = {},
): Promise<T> {
  if (!UUID.test(accountId)) {
    throw new Error('withTenant() needs a valid account id');
  }
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT set_config('role', ${TENANT_ROLE}, true), set_config('app.account_id', ${accountId}, true)`;
      return fn(tx);
    },
    { timeout: options.timeoutMs ?? 15_000, maxWait: 5_000 },
  );
}
