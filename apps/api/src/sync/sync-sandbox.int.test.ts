import { type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSandboxApp } from '@portal/tms-sandbox';
import { prisma } from '../db/prisma';
import { SlidingWindowLimiter } from '../lib/rate-limiter';
import { createLogger } from '../logger';
import { TmsHttpClient } from '../tms/client';
import { createAccount, uniq } from '../../test/factories';
import { DEFAULT_SYNC_OPTIONS, SyncService } from './sync-service';

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server = createSandboxApp({ apiKey: 'k', callsPerMinute: 10_000 }).listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.close();
  await prisma.$disconnect();
});

describe('sync against the TMS sandbox over HTTP', () => {
  it('backfills a new code and stores no carrier data anywhere', async () => {
    const account = await createAccount();
    const code = uniq('TEST').toUpperCase();
    await prisma.tmsCode.create({
      data: { code, accountId: account.id, addedBy: 'ops@test', backfillStatus: 'PENDING' },
    });
    const tms = new TmsHttpClient({
      baseUrl,
      apiKey: 'k',
      limiter: new SlidingWindowLimiter(10_000),
    });
    const sync = new SyncService(prisma, tms, createLogger('silent'), DEFAULT_SYNC_OPTIONS);
    // Make sure only this code is synced by this run.
    await prisma.account.updateMany({
      where: { id: { not: account.id }, status: 'ACTIVE' },
      data: { status: 'INACTIVE' },
    });
    const summary = await sync.runOnce('test');
    expect(summary.errors).toEqual([]);

    const rows = await prisma.shipment.findMany({ where: { tmsCustomerCode: code } });
    expect(rows.length).toBeGreaterThan(20);
    expect(new Set(rows.map((r) => r.accountId))).toEqual(new Set([account.id]));
    const statuses = new Set(rows.map((r) => r.status));
    expect(statuses.has('DELIVERED')).toBe(true);

    const dump = JSON.stringify(
      await prisma.$queryRaw`SELECT to_jsonb(s) AS row FROM shipments s WHERE tms_customer_code = ${code}`,
    );
    expect(dump).not.toMatch(/rateUsd|Red Line Transport|Blue Ridge Carriers|Prairie Freight/);

    const mapped = await prisma.tmsCode.findUniqueOrThrow({ where: { code } });
    expect(mapped.backfillStatus).toBe('DONE');
  });
});
