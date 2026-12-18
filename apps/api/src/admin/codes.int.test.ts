import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../db/prisma';
import { buildTestApp } from '../../test/app';
import { createAccount, createShipment, uniq } from '../../test/factories';
import { tmsLoad } from '../../test/fake-tms';
import { admin, staffSignIn } from '../../test/http';

afterAll(() => prisma.$disconnect());

const { app, tms } = buildTestApp();
let staff: string;
const asStaff = () => admin(app, staff);
const DAY = 24 * 3600 * 1000;

beforeAll(async () => {
  staff = await staffSignIn(app, 'sam.ops');
});

/** A customer code the fake TMS knows, with loads picked up `daysAgo` days ago. */
function tmsCustomer(name: string, daysAgo: number[]) {
  const code = uniq('C').toUpperCase();
  tms.customers.set(code, name);
  for (const d of daysAgo) tms.add(tmsLoad(code, { at: new Date(Date.now() - d * DAY) }));
  return code;
}

describe('Check (acceptance 2)', () => {
  it('shows the TMS customer name and how many loads it had in the last 30 days', async () => {
    const code = tmsCustomer('Acme Foods - Columbus Plant', [1, 5, 12, 29, 45, 80]);
    const res = await asStaff()
      .post('/api/tms-codes/check')
      .send({ code: ` ${code.toLowerCase()} ` });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      code,
      found: true,
      tmsCustomerName: 'Acme Foods - Columbus Plant',
      tmsActive: true,
      recentLoads: 4,
      windowDays: 30,
      mappedTo: null,
      historyLoad: true,
    });
  });

  it('says so when the TMS has no such customer', async () => {
    const res = await asStaff().post('/api/tms-codes/check').send({ code: 'NOPE404' });
    expect(res.body).toMatchObject({ found: false, tmsCustomerName: null, recentLoads: null });
  });

  it('shows which account already has the code', async () => {
    const owner = await createAccount({ name: 'Globex Industrial' });
    const code = tmsCustomer('Globex', [3]);
    await asStaff().post(`/api/accounts/${owner.id}/codes`).send({ code });
    const res = await asStaff().post('/api/tms-codes/check').send({ code });
    expect(res.body.mappedTo).toEqual({
      id: owner.id,
      name: 'Globex Industrial',
      slug: owner.slug,
    });
  });

  it('rejects malformed codes', async () => {
    const res = await asStaff().post('/api/tms-codes/check').send({ code: 'acme 01!' });
    expect(res.status).toBe(400);
  });

  it('reports a TMS outage without failing the page', async () => {
    const code = tmsCustomer('Flaky', []);
    tms.failCodes.add(code);
    const res = await asStaff().post('/api/tms-codes/check').send({ code });
    expect(res.status).toBe(502);
    expect(res.body.message).toMatch(/TMS did not answer/);
  });
});

describe('adding and removing codes', () => {
  it('adds a first-time code with a 90-day history load, and logs it', async () => {
    const account = await createAccount();
    const code = tmsCustomer('Initech', [2]);
    const res = await asStaff().post(`/api/accounts/${account.id}/codes`).send({ code });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ code, tmsCustomerName: 'Initech', backfillStatus: 'PENDING' });

    const detail = await asStaff().get(`/api/accounts/${account.id}`);
    expect(detail.body.codes.map((c: { code: string }) => c.code)).toEqual([code]);
    const history = await asStaff().get(`/api/accounts/${account.id}/history`);
    expect(history.body.items[0]).toMatchObject({
      action: 'code.added',
      summary: `Added TMS code ${code} (Initech)`,
      actorEmail: 'sam.ops@buckeyefreight.test',
    });
  });

  it('refuses codes the TMS does not know', async () => {
    const account = await createAccount();
    const res = await asStaff().post(`/api/accounts/${account.id}/codes`).send({ code: 'GHOST1' });
    expect(res.status).toBe(422);
    expect(await prisma.tmsCode.count({ where: { code: 'GHOST1' } })).toBe(0);
  });

  it('keeps each code on one account at a time', async () => {
    const a = await createAccount({ name: 'Acme' });
    const b = await createAccount({ name: 'Globex' });
    const code = tmsCustomer('Shared?', [1]);
    await asStaff().post(`/api/accounts/${a.id}/codes`).send({ code });
    const again = await asStaff().post(`/api/accounts/${a.id}/codes`).send({ code });
    expect(again.status).toBe(409);
    const other = await asStaff().post(`/api/accounts/${b.id}/codes`).send({ code });
    expect(other.status).toBe(409);
    expect(other.body.message).toBe(`${code} belongs to Acme. Remove it there first.`);
  });

  it('moves a code: old shipments stay, no second history load, both moves recorded', async () => {
    const a = await createAccount();
    const b = await createAccount();
    const code = tmsCustomer('Mover', [1]);
    await asStaff().post(`/api/accounts/${a.id}/codes`).send({ code });
    const old = await createShipment(a.id, { tmsCustomerCode: code });

    expect((await asStaff().delete(`/api/accounts/${a.id}/codes/${code}`)).status).toBe(204);
    const moved = await asStaff().post(`/api/accounts/${b.id}/codes`).send({ code });
    expect(moved.body.backfillStatus).toBe('NOT_NEEDED');

    expect((await prisma.shipment.findUniqueOrThrow({ where: { id: old.id } })).accountId).toBe(
      a.id,
    );
    const assignments = await prisma.tmsCodeAssignment.findMany({
      where: { code },
      orderBy: { assignedAt: 'asc' },
    });
    expect(assignments.map((x) => [x.accountId, x.unassignedAt !== null])).toEqual([
      [a.id, true],
      [b.id, false],
    ]);
    const historyA = await asStaff().get(`/api/accounts/${a.id}/history`);
    expect(historyA.body.items[0]).toMatchObject({ action: 'code.removed' });
  });

  it('only removes codes from the account they are on', async () => {
    const a = await createAccount();
    const b = await createAccount();
    const code = tmsCustomer('Mine', [1]);
    await asStaff().post(`/api/accounts/${a.id}/codes`).send({ code });
    expect((await asStaff().delete(`/api/accounts/${b.id}/codes/${code}`)).status).toBe(404);
    expect(await prisma.tmsCode.count({ where: { code, accountId: a.id } })).toBe(1);
  });
});
