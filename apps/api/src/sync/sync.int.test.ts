import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../db/prisma';
import { SlidingWindowLimiter } from '../lib/rate-limiter';
import { createLogger } from '../logger';
import { type TmsApi } from '../tms/types';
import { createAccount, createCode, uniq } from '../../test/factories';
import { FakeTms, tmsLoad } from '../../test/fake-tms';
import { JobLeases } from './lease';
import { DEFAULT_SYNC_OPTIONS, SyncService } from './sync-service';

afterAll(() => prisma.$disconnect());

const logger = createLogger('silent');
const code = () => uniq('TEST').toUpperCase();

function service(tms: TmsApi, opts = {}) {
  return new SyncService(prisma, tms, logger, { ...DEFAULT_SYNC_OPTIONS, ...opts });
}

async function shipmentsOf(loadIds: string[]) {
  return prisma.shipment.findMany({ where: { tmsLoadId: { in: loadIds } } });
}

describe('sync job', () => {
  it('pulls loads for every code of every active account and stamps each account', async () => {
    const tms = new FakeTms();
    const acme = await createAccount();
    const globex = await createAccount();
    const [a1, a2, g1] = [code(), code(), code()];
    await createCode(acme.id, a1);
    await createCode(acme.id, a2); // a second plant of the same customer
    await createCode(globex.id, g1);
    const la1 = tms.add(tmsLoad(a1));
    const la2 = tms.add(tmsLoad(a2));
    const lg1 = tms.add(tmsLoad(g1));

    await service(tms).runOnce();

    const rows = await shipmentsOf([la1.loadId, la2.loadId, lg1.loadId]);
    const byLoad = Object.fromEntries(rows.map((r) => [r.tmsLoadId, r]));
    expect(byLoad[la1.loadId]!.accountId).toBe(acme.id);
    expect(byLoad[la2.loadId]!.accountId).toBe(acme.id);
    expect(byLoad[lg1.loadId]!.accountId).toBe(globex.id);
    expect(byLoad[la2.loadId]!.tmsCustomerCode).toBe(a2);
  });

  it('does not sync codes of an inactive account', async () => {
    const tms = new FakeTms();
    const sleepy = await createAccount({ status: 'INACTIVE' });
    const c = code();
    await createCode(sleepy.id, c);
    const load = tms.add(tmsLoad(c));
    await service(tms).runOnce();
    expect(await shipmentsOf([load.loadId])).toEqual([]);
  });

  it('keeps past loads with the old account when a code moves; only new loads follow it', async () => {
    const tms = new FakeTms();
    const oldOwner = await createAccount();
    const newOwner = await createAccount();
    const c = code();
    await createCode(oldOwner.id, c);
    const before = tms.add(tmsLoad(c));
    await service(tms).runOnce();

    // Staff move the code to another account.
    await prisma.tmsCode.update({ where: { code: c }, data: { accountId: newOwner.id } });
    // The old load keeps changing in the TMS, and a new load is booked.
    tms.add({ ...before, status: 'IN_TRANSIT', updatedAt: new Date().toISOString() });
    const after = tms.add(tmsLoad(c, { updatedAt: new Date().toISOString() }));
    await service(tms).runOnce();

    const [oldRow] = await shipmentsOf([before.loadId]);
    const [newRow] = await shipmentsOf([after.loadId]);
    expect(oldRow!.accountId).toBe(oldOwner.id);
    expect(oldRow!.status).toBe('IN_TRANSIT'); // still updated...
    expect(newRow!.accountId).toBe(newOwner.id); // ...but only new loads follow the code
  });

  it('ignores a load the TMS returns under the wrong customer code', async () => {
    const tms = new FakeTms();
    const acme = await createAccount();
    const c = code();
    await createCode(acme.id, c);
    const stray = tmsLoad('SOMEONE-ELSE');
    tms.loads.set(c, [stray]);
    await service(tms).runOnce();
    expect(await shipmentsOf([stray.loadId])).toEqual([]);
  });

  it('stores events under the shipment’s account and never duplicates them', async () => {
    const tms = new FakeTms();
    const acme = await createAccount();
    const c = code();
    await createCode(acme.id, c);
    const load = tms.add(tmsLoad(c));
    await service(tms).runOnce();
    tms.add({ ...load, updatedAt: new Date().toISOString() });
    await service(tms).runOnce();
    const [row] = await shipmentsOf([load.loadId]);
    const events = await prisma.shipmentEvent.findMany({ where: { shipmentId: row!.id } });
    expect(events).toHaveLength(2);
    expect(new Set(events.map((e) => e.accountId))).toEqual(new Set([acme.id]));
  });

  it('moves the cursor forward and asks only for recent changes (with overlap)', async () => {
    const tms = new FakeTms();
    const acme = await createAccount();
    const c = code();
    await createCode(acme.id, c);
    const load = tms.add(tmsLoad(c));
    const svc = service(tms);
    await svc.runOnce();
    const mapped = await prisma.tmsCode.findUniqueOrThrow({ where: { code: c } });
    expect(mapped.syncCursor?.toISOString()).toBe(load.updatedAt);
    expect(mapped.lastSyncedAt).not.toBeNull();

    const spy: Date[] = [];
    const orig = tms.listLoads.bind(tms);
    tms.listLoads = async (q) => {
      if (q.customerCode === c && q.updatedSince) spy.push(q.updatedSince);
      return orig(q);
    };
    await svc.runOnce();
    expect(spy[0]!.getTime()).toBe(Date.parse(load.updatedAt) - DEFAULT_SYNC_OPTIONS.overlapMs);
  });

  it('ignores stale data older than what is stored', async () => {
    const tms = new FakeTms();
    const acme = await createAccount();
    const c = code();
    await createCode(acme.id, c);
    const load = tmsLoad(c, { status: 'DELIVERED' });
    const svc = service(tms);
    await svc.upsertLoad(load, { code: c, accountId: acme.id });
    const stale = { ...load, status: 'DISPATCHED', updatedAt: new Date(0).toISOString() };
    expect(await svc.upsertLoad(stale, { code: c, accountId: acme.id })).toBe('skipped');
    const [row] = await shipmentsOf([load.loadId]);
    expect(row!.status).toBe('DELIVERED');
  });

  it('keeps going when one code fails and records the error on that code', async () => {
    const tms = new FakeTms();
    const acme = await createAccount();
    const [bad, good] = [code(), code()];
    await createCode(acme.id, bad);
    await createCode(acme.id, good);
    tms.failCodes.add(bad);
    const ok = tms.add(tmsLoad(good));
    const summary = await service(tms).runOnce();
    expect(summary.errors.map((e) => e.code)).toContain(bad);
    expect(await shipmentsOf([ok.loadId])).toHaveLength(1);
    const badRow = await prisma.tmsCode.findUniqueOrThrow({ where: { code: bad } });
    expect(badRow.lastSyncError).toMatch(/TMS error/);
  });
});

describe('90-day backfill for a newly added code', () => {
  it('loads history page by page across runs within the page budget', async () => {
    const tms = new FakeTms();
    const acme = await createAccount();
    const c = code();
    await prisma.tmsCode.create({
      data: { code: c, accountId: acme.id, addedBy: 'ops@test', backfillStatus: 'PENDING' },
    });
    const now = Date.now();
    const old: string[] = [];
    for (let i = 0; i < 25; i++) {
      const at = new Date(now - (i + 2) * 86_400_000); // 2..26 days ago
      old.push(tms.add(tmsLoad(c, { at, updatedAt: at.toISOString() })).loadId);
    }
    const tooOld = tms.add(
      tmsLoad(c, {
        at: new Date(now - 120 * 86_400_000),
        updatedAt: new Date(now - 120 * 86_400_000).toISOString(),
      }),
    );

    const svc = service(tms, { pageSize: 10, backfillPagesPerRun: 2 });
    await svc.runOnce();
    let row = await prisma.tmsCode.findUniqueOrThrow({ where: { code: c } });
    expect(row.backfillStatus).toBe('RUNNING');
    expect(row.backfillNextPage).toBe(3);

    await svc.runOnce();
    row = await prisma.tmsCode.findUniqueOrThrow({ where: { code: c } });
    expect(row.backfillStatus).toBe('DONE');
    expect(row.backfillCompletedAt).not.toBeNull();

    const rows = await shipmentsOf([...old, tooOld.loadId]);
    expect(rows.map((r) => r.tmsLoadId).sort()).toEqual([...old].sort());
    expect(new Set(rows.map((r) => r.accountId))).toEqual(new Set([acme.id]));
  });

  it('does not backfill codes that were mapped before', async () => {
    const tms = new FakeTms();
    const acme = await createAccount();
    const c = code();
    await createCode(acme.id, c); // NOT_NEEDED
    const at = new Date(Date.now() - 10 * 86_400_000);
    const old = tms.add(tmsLoad(c, { at, updatedAt: at.toISOString() }));
    await service(tms).runOnce();
    expect(await shipmentsOf([old.loadId])).toEqual([]);
  });
});

describe('call budget', () => {
  it('syncs 40 codes well inside a 10-minute cycle at 45 TMS calls a minute', async () => {
    let clock = Date.now();
    const limiter = new SlidingWindowLimiter(
      45,
      () => clock,
      async (ms) => {
        clock += ms;
      },
    );
    const inner = new FakeTms();
    const limited: TmsApi = {
      getCustomer: async (c) => (await limiter.acquire(), inner.getCustomer(c)),
      listLoads: async (q) => (await limiter.acquire(), inner.listLoads(q)),
      listDocuments: async (id) => (await limiter.acquire(), inner.listDocuments(id)),
      downloadDocument: async (id, d) => (await limiter.acquire(), inner.downloadDocument(id, d)),
    };
    const account = await createAccount();
    for (let i = 0; i < 40; i++) {
      const c = code();
      await createCode(account.id, c);
      inner.add(tmsLoad(c));
    }
    const start = clock;
    // Only this account's codes, so other test files' codes don't count.
    await prisma.account.updateMany({
      where: { id: { not: account.id }, status: 'ACTIVE' },
      data: { status: 'INACTIVE' },
    });
    await service(limited).runOnce();
    const minutes = (clock - start) / 60_000;
    expect(inner.calls).toBe(40);
    expect(minutes).toBeLessThan(1);
  });
});

describe('job lease', () => {
  it('lets only one holder run the sync at a time', async () => {
    const leases = new JobLeases(prisma);
    const name = uniq('lease-');
    expect(await leases.acquire(name, 'worker-a', 60_000)).toBe(true);
    expect(await leases.acquire(name, 'worker-b', 60_000)).toBe(false);
    expect(await leases.acquire(name, 'worker-a', 60_000)).toBe(true); // renew
    await leases.release(name, 'worker-a');
    expect(await leases.acquire(name, 'worker-b', 60_000)).toBe(true);
  });

  it('takes over an expired lease from a crashed worker', async () => {
    const leases = new JobLeases(prisma);
    const name = uniq('lease-');
    expect(await leases.acquire(name, 'crashed', 1)).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(await leases.acquire(name, 'worker-b', 60_000)).toBe(true);
  });
});
