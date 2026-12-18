import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../db/prisma';
import { createAccount, createShipment, createUser, uniq } from '../../test/factories';
import { buildTestApp } from '../../test/app';
import { on, passwordHash, signIn } from '../../test/http';

afterAll(() => prisma.$disconnect());

const { app, tms } = buildTestApp();

async function signedIn(accountOverrides = {}) {
  const account = await createAccount(accountOverrides);
  const user = await createUser(account.id, { passwordHash: await passwordHash() });
  const cookie = await signIn(app, account.slug, user.email);
  return { account, user, api: on(app, account.slug, cookie) };
}

describe('shipment list and search', () => {
  it('requires sign-in', async () => {
    const account = await createAccount();
    expect((await on(app, account.slug).get('/api/shipments')).status).toBe(401);
  });

  it('lists the account’s shipments newest pickup first, with paging', async () => {
    const { account, api } = await signedIn();
    for (let i = 0; i < 5; i++) {
      await createShipment(account.id, {
        pickupAppointmentStart: new Date(Date.now() - i * 86_400_000),
        loadNumber: `PG${i}${uniq()}`,
      });
    }
    const res = await api.get('/api/shipments?pageSize=2&page=1');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(5);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items[0].loadNumber.startsWith('PG0')).toBe(true);
    const page3 = await api.get('/api/shipments?pageSize=2&page=3');
    expect(page3.body.items).toHaveLength(1);
  });

  it('searches load, PO, BOL and reference numbers and cities', async () => {
    const { account, api } = await signedIn();
    const target = await createShipment(account.id, {
      poNumber: 'PO-777123',
      bolNumber: 'BOL-55',
      customerReference: 'DOCK-9',
      destinationCity: 'Louisville',
    });
    await createShipment(account.id, { poNumber: 'PO-000001' });
    for (const q of ['777123', 'bol-55', 'DOCK-9', 'louisville', target.loadNumber]) {
      const res = await api.get(`/api/shipments?q=${encodeURIComponent(q)}`);
      expect(
        res.body.items.map((s: { id: string }) => s.id),
        q,
      ).toEqual([target.id]);
    }
  });

  it('filters by status', async () => {
    const { account, api } = await signedIn();
    await createShipment(account.id, { status: 'DELIVERED' });
    await createShipment(account.id, { status: 'IN_TRANSIT', isLate: true });
    await createShipment(account.id, { status: 'DISPATCHED' });
    expect((await api.get('/api/shipments?status=delivered')).body.total).toBe(1);
    expect((await api.get('/api/shipments?status=active')).body.total).toBe(2);
    expect((await api.get('/api/shipments?status=late')).body.total).toBe(1);
    expect((await api.get('/api/shipments?status=DISPATCHED')).body.total).toBe(1);
  });

  it('never exposes internal TMS ids or codes', async () => {
    const { account, api } = await signedIn();
    await createShipment(account.id);
    const res = await api.get('/api/shipments');
    const item = res.body.items[0];
    expect(item).not.toHaveProperty('tmsLoadId');
    expect(item).not.toHaveProperty('tmsCustomerCode');
    expect(item).not.toHaveProperty('accountId');
  });
});

describe('CSV export', () => {
  it('exports the filtered list with times in the account’s time zone', async () => {
    const { account, api } = await signedIn({ timeZone: 'America/Chicago' });
    await createShipment(account.id, {
      loadNumber: 'CSV1',
      poNumber: '=cmd()',
      pickupAppointmentStart: new Date('2026-03-05T19:07:00Z'),
    });
    const res = await api.get('/api/shipments/export.csv');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="?.*-shipments-/);
    const lines = res.text.replace('\uFEFF', '').trim().split('\r\n');
    expect(lines[0]).toMatch(/^Load #,PO #,BOL #/);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('2026-03-05 13:07 CST');
    expect(lines[1]).toContain("'=cmd()");
  });
});

describe('shipment detail', () => {
  it('returns the status timeline in order', async () => {
    const { account, api } = await signedIn();
    const s = await createShipment(account.id);
    await prisma.shipmentEvent.createMany({
      data: [
        {
          shipmentId: s.id,
          accountId: account.id,
          tmsEventId: 'b',
          description: 'Picked up',
          occurredAt: new Date('2026-01-02T10:00:00Z'),
          status: 'IN_TRANSIT',
        },
        {
          shipmentId: s.id,
          accountId: account.id,
          tmsEventId: 'a',
          description: 'Dispatched',
          occurredAt: new Date('2026-01-01T10:00:00Z'),
          status: 'DISPATCHED',
        },
      ],
    });
    const res = await api.get(`/api/shipments/${s.id}`);
    expect(res.status).toBe(200);
    expect(res.body.timeline.map((e: { description: string }) => e.description)).toEqual([
      'Dispatched',
      'Picked up',
    ]);
  });

  it('answers 404 for malformed and unknown ids', async () => {
    const { api } = await signedIn();
    expect((await api.get('/api/shipments/not-a-uuid')).status).toBe(404);
    expect((await api.get('/api/shipments/00000000-0000-4000-8000-000000000000')).status).toBe(404);
  });
});

describe('documents', () => {
  async function withDocs(invoicesEnabled: boolean) {
    const ctx = await signedIn({ invoicesEnabled });
    const s = await createShipment(ctx.account.id, { status: 'DELIVERED' });
    tms.documents.set(s.tmsLoadId, [
      { id: 'd-bol', type: 'BOL', fileName: 'bol.pdf', contentType: 'application/pdf' },
      { id: 'd-pod', type: 'POD', fileName: 'pod.pdf', contentType: 'application/pdf' },
      { id: 'd-inv', type: 'INVOICE', fileName: 'inv.pdf', contentType: 'application/pdf' },
      { id: 'd-rc', type: 'RATE_CONFIRMATION', fileName: 'rc.pdf', contentType: 'application/pdf' },
      { id: 'd-x', type: 'CARRIER_SETTLEMENT', fileName: 'x.pdf', contentType: 'application/pdf' },
    ]);
    return { ...ctx, s };
  }

  it('lists BOL, POD and invoices (when allowed), never rate confirmations', async () => {
    const { api, s } = await withDocs(true);
    const res = await api.get(`/api/shipments/${s.id}/documents`);
    expect(res.body.items.map((d: { type: string }) => d.type)).toEqual(['BOL', 'POD', 'INVOICE']);
  });

  it('hides invoices when the account’s invoice setting is off', async () => {
    const { api, s } = await withDocs(false);
    const res = await api.get(`/api/shipments/${s.id}/documents`);
    expect(res.body.items.map((d: { type: string }) => d.type)).toEqual(['BOL', 'POD']);
    expect((await api.get(`/api/shipments/${s.id}/documents/d-inv`)).status).toBe(404);
  });

  it('downloads an allowed document as an attachment', async () => {
    const { api, s } = await withDocs(true);
    const res = await api.get(`/api/shipments/${s.id}/documents/d-pod`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="?pod.pdf"?$/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('refuses a rate confirmation or unknown type even when asked for by id', async () => {
    const { api, s } = await withDocs(true);
    expect((await api.get(`/api/shipments/${s.id}/documents/d-rc`)).status).toBe(404);
    expect((await api.get(`/api/shipments/${s.id}/documents/d-x`)).status).toBe(404);
  });

  it('answers 503 when the TMS is unavailable', async () => {
    const { api, s } = await withDocs(true);
    const original = tms.listDocuments;
    tms.listDocuments = async () => {
      throw new Error('down');
    };
    try {
      expect((await api.get(`/api/shipments/${s.id}/documents`)).status).toBe(503);
    } finally {
      tms.listDocuments = original;
    }
  });
});
