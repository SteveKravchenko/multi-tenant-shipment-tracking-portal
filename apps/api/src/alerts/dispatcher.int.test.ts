import { type Account, type AlertEvent, type User } from '../generated/prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../db/prisma';
import { buildTestApp } from '../../test/app';
import { createAccount, createShipment, createUser, uniq } from '../../test/factories';
import { on } from '../../test/http';
import { type EmailMessage, MemoryMailer } from '../mail/mailer';
import { AlertDispatcher } from './dispatcher';

afterAll(() => prisma.$disconnect());

const { app, config, tms, logger } = (() => {
  const t = buildTestApp();
  return { ...t, logger: t.deps.logger };
})();

const MIN = 60_000;
let now = new Date();
let mailer: MemoryMailer;
let dispatcher: AlertDispatcher;

function minutesAgo(m: number) {
  return new Date(now.getTime() - m * MIN);
}

async function enable(
  account: Account,
  event: AlertEvent,
  users: User[],
  externalEmails: string[] = [],
  enabledAt = minutesAgo(60),
) {
  await prisma.alertSetting.upsert({
    where: { accountId_event: { accountId: account.id, event } },
    create: {
      accountId: account.id,
      event,
      enabled: true,
      enabledAt,
      recipientUserIds: users.map((u) => u.id),
      externalEmails,
    },
    update: { enabled: true, enabledAt, recipientUserIds: users.map((u) => u.id), externalEmails },
  });
}

async function setup(name = 'Acme Foods') {
  const account = await createAccount({ name, accentColor: '#0f766e' });
  const alice = await createUser(account.id, { email: `${uniq('alice')}@acme.example` });
  const bob = await createUser(account.id, { email: `${uniq('bob')}@acme.example` });
  return { account, alice, bob };
}

const mineOf = (account: Account) => (m: EmailMessage) =>
  m.html.includes(`https://${account.slug}.portal.test`);

beforeEach(() => {
  now = new Date();
  mailer = new MemoryMailer();
  dispatcher = new AlertDispatcher(prisma, mailer, config, logger, () => now);
});

describe('alert emails', () => {
  it('go once per load, only to the account’s chosen recipients (acceptance 7)', async () => {
    const a = await setup();
    const b = await setup('Globex');
    await enable(a.account, 'PICKED_UP', [a.alice], ['Dock@Acme.example']);
    await enable(b.account, 'PICKED_UP', [b.alice]);
    const loadA = await createShipment(a.account.id, { pickedUpAt: minutesAgo(5) });
    const loadB = await createShipment(b.account.id, { pickedUpAt: minutesAgo(5) });

    await dispatcher.runOnce();

    const toA = mailer.sent.filter(mineOf(a.account));
    expect(toA.map((m) => m.to).sort()).toEqual([[a.alice.email], ['dock@acme.example']].sort());
    expect(mailer.to(a.bob.email)).toEqual([]);
    for (const m of toA) {
      expect(m.subject).toBe(`Picked up: load ${loadA.loadNumber}, Columbus, OH to Chicago, IL`);
      expect(m.fromName).toBe('Acme Foods shipment tracking');
      expect(m.html).toContain('#0f766e');
      expect(m.html).toContain(`https://${a.account.slug}.portal.test/shipments/${loadA.id}`);
      expect(m.html).not.toContain(b.account.slug);
      expect(m.html).not.toContain(loadB.loadNumber);
    }
    // Globex's recipient hears about Globex's load only.
    expect(mailer.to(b.alice.email).map((m) => m.subject)).toEqual([
      `Picked up: load ${loadB.loadNumber}, Columbus, OH to Chicago, IL`,
    ]);

    // A second run (and a third) sends nothing again.
    mailer.clear();
    await dispatcher.runOnce();
    await dispatcher.runOnce();
    expect(mailer.sent.filter((m) => mineOf(a.account)(m) || mineOf(b.account)(m))).toEqual([]);

    const delivery = await prisma.alertDelivery.findUniqueOrThrow({
      where: { shipmentId_event: { shipmentId: loadA.id, event: 'PICKED_UP' } },
    });
    expect(delivery).toMatchObject({ status: 'SENT', attempts: 1 });
    expect(delivery.recipients.sort()).toEqual([a.alice.email, 'dock@acme.example'].sort());
  });

  it('show times in the account’s time zone', async () => {
    const a = await setup();
    await prisma.account.update({
      where: { id: a.account.id },
      data: { timeZone: 'America/Los_Angeles' },
    });
    await enable(a.account, 'PICKED_UP', [a.alice]);
    const pickedUpAt = minutesAgo(5);
    await createShipment(a.account.id, { pickedUpAt });
    await dispatcher.runOnce();
    const [email] = mailer.to(a.alice.email);
    expect(email?.text).toMatch(/Picked up: .* (PST|PDT)/);
  });

  it('skip deactivated users and send nothing when no one is left', async () => {
    const a = await setup();
    await enable(a.account, 'DELIVERED', [a.alice]);
    await prisma.user.update({ where: { id: a.alice.id }, data: { status: 'DEACTIVATED' } });
    const load = await createShipment(a.account.id, {
      status: 'DELIVERED',
      deliveredAt: minutesAgo(3),
    });
    await dispatcher.runOnce();
    expect(mailer.sent.filter(mineOf(a.account))).toEqual([]);
    const delivery = await prisma.alertDelivery.findUniqueOrThrow({
      where: { shipmentId_event: { shipmentId: load.id, event: 'DELIVERED' } },
    });
    expect(delivery).toMatchObject({ status: 'SKIPPED', detail: 'No active recipients.' });
  });

  it('never send old news: backfilled loads, events before the alert was on', async () => {
    const a = await setup();
    await enable(a.account, 'DELIVERED', [a.alice], [], minutesAgo(30));
    // Delivered two days ago (for example loaded by the 90-day backfill of a new code).
    await createShipment(a.account.id, {
      status: 'DELIVERED',
      deliveredAt: minutesAgo(2 * 24 * 60),
    });
    // Delivered an hour ago, before the alert was turned on.
    await createShipment(a.account.id, { status: 'DELIVERED', deliveredAt: minutesAgo(60) });
    const fresh = await createShipment(a.account.id, {
      status: 'DELIVERED',
      deliveredAt: minutesAgo(10),
    });
    await dispatcher.runOnce();
    expect(mailer.to(a.alice.email).map((m) => m.subject)).toEqual([
      `Delivered: load ${fresh.loadNumber}, Columbus, OH to Chicago, IL`,
    ]);
  });

  it('send nothing for alerts that are off', async () => {
    const a = await setup();
    await enable(a.account, 'PICKED_UP', [a.alice]);
    await prisma.alertSetting.update({
      where: { accountId_event: { accountId: a.account.id, event: 'PICKED_UP' } },
      data: { enabled: false, enabledAt: null },
    });
    const load = await createShipment(a.account.id, { pickedUpAt: minutesAgo(5) });
    await dispatcher.runOnce();
    expect(mailer.sent.filter(mineOf(a.account))).toEqual([]);
    expect(await prisma.alertDelivery.count({ where: { shipmentId: load.id } })).toBe(0);
  });

  it('stop while the account is deactivated and resume after reactivation (acceptance 8)', async () => {
    const a = await setup();
    await enable(a.account, 'PICKED_UP', [a.alice]);
    await prisma.account.update({
      where: { id: a.account.id },
      data: { status: 'INACTIVE', statusChangedAt: minutesAgo(30) },
    });
    const during = await createShipment(a.account.id, { pickedUpAt: minutesAgo(20) });
    await dispatcher.runOnce();
    expect(mailer.sent.filter(mineOf(a.account))).toEqual([]);
    expect(await prisma.alertDelivery.count({ where: { shipmentId: during.id } })).toBe(0);

    await prisma.account.update({
      where: { id: a.account.id },
      data: { status: 'ACTIVE', statusChangedAt: minutesAgo(10) },
    });
    const after = await createShipment(a.account.id, { pickedUpAt: minutesAgo(5) });
    await dispatcher.runOnce();
    // Only the event after reactivation; nothing that happened while it was off.
    expect(mailer.to(a.alice.email).map((m) => m.subject)).toEqual([
      `Picked up: load ${after.loadNumber}, Columbus, OH to Chicago, IL`,
    ]);
  });

  it('drop a pending email when the account is deactivated before it goes out', async () => {
    const a = await setup();
    await enable(a.account, 'PICKED_UP', [a.alice]);
    const load = await createShipment(a.account.id, { pickedUpAt: minutesAgo(5) });
    await prisma.alertDelivery.create({
      data: { accountId: a.account.id, shipmentId: load.id, event: 'PICKED_UP', status: 'PENDING' },
    });
    await prisma.account.update({
      where: { id: a.account.id },
      data: { status: 'INACTIVE', statusChangedAt: now },
    });
    await dispatcher.runOnce();
    expect(mailer.to(a.alice.email)).toEqual([]);
    expect(
      await prisma.alertDelivery.findUniqueOrThrow({
        where: { shipmentId_event: { shipmentId: load.id, event: 'PICKED_UP' } },
      }),
    ).toMatchObject({ status: 'SKIPPED', detail: 'Account is deactivated.' });
  });

  it('send "running late" once, and not for loads that were already delivered', async () => {
    const a = await setup();
    await enable(a.account, 'LATE', [a.alice]);
    await enable(a.account, 'PICKED_UP', [a.alice]);
    const late = await createShipment(a.account.id, {
      isLate: true,
      lateFlaggedAt: minutesAgo(2),
      eta: new Date(now.getTime() + 5 * 60 * MIN),
      deliveryAppointmentStart: new Date(now.getTime() + 2 * 60 * MIN),
      lastLocationCity: 'Fort Wayne',
      lastLocationState: 'IN',
    });
    // Picked up and delivered between two syncs: the "picked up" email would be stale news.
    const quick = await createShipment(a.account.id, {
      status: 'DELIVERED',
      pickedUpAt: minutesAgo(50),
      deliveredAt: minutesAgo(5),
      isLate: true,
      lateFlaggedAt: minutesAgo(5),
    });
    await dispatcher.runOnce();
    await dispatcher.runOnce();

    const subjects = mailer.to(a.alice.email).map((m) => m.subject);
    expect(subjects).toEqual([
      `Running late: load ${late.loadNumber}, Columbus, OH to Chicago, IL`,
    ]);
    const [email] = mailer.to(a.alice.email);
    expect(email?.text).toContain('Last location: Fort Wayne, IN');
    expect(email?.text).toContain('likely to miss its delivery appointment');
    expect(
      await prisma.alertDelivery.findMany({
        where: { shipmentId: quick.id },
        select: { event: true, status: true },
      }),
    ).toEqual([{ event: 'PICKED_UP', status: 'SKIPPED' }]);
  });

  it('retry failed sends without emailing anyone twice, then give up', async () => {
    const a = await setup();
    await enable(a.account, 'PICKED_UP', [a.alice, a.bob], ['dock@acme.example']);
    const failing = new Map([
      [a.bob.email, 1], // fails once, then works
      ['dock@acme.example', 99], // never works
    ]);
    const flaky: MemoryMailer = Object.assign(new MemoryMailer(), {
      async send(this: MemoryMailer, m: EmailMessage) {
        const left = failing.get(m.to[0]!) ?? 0;
        if (left > 0) {
          failing.set(m.to[0]!, left - 1);
          throw new Error('SES throttled');
        }
        this.sent.push(m);
      },
    });
    const d = new AlertDispatcher(prisma, flaky, config, logger, () => now);
    const load = await createShipment(a.account.id, { pickedUpAt: minutesAgo(5) });
    const row = () =>
      prisma.alertDelivery.findUniqueOrThrow({
        where: { shipmentId_event: { shipmentId: load.id, event: 'PICKED_UP' } },
      });

    await d.runOnce();
    expect(await row()).toMatchObject({ status: 'PENDING', attempts: 1 });
    expect((await row()).detail).toContain('SES throttled');
    await d.runOnce();
    expect(await row()).toMatchObject({ status: 'PENDING', attempts: 2 });
    await d.runOnce();
    const final = await row();
    expect(final).toMatchObject({ status: 'FAILED', attempts: 3 });
    expect(final.detail).toContain('dock@acme.example');
    expect(final.recipients.sort()).toEqual([a.alice.email, a.bob.email].sort());
    // Exactly one email each, despite three runs.
    expect(flaky.to(a.alice.email)).toHaveLength(1);
    expect(flaky.to(a.bob.email)).toHaveLength(1);
    await d.runOnce();
    expect(flaky.to(a.alice.email)).toHaveLength(1);
  });
});

describe('the delivered email', () => {
  it('links to the proof of delivery, which works without signing in', async () => {
    const a = await setup();
    const b = await setup('Globex');
    await enable(a.account, 'DELIVERED', [a.alice], ['dock@acme.example']);
    const load = await createShipment(a.account.id, {
      status: 'DELIVERED',
      deliveredAt: minutesAgo(5),
    });
    await dispatcher.runOnce();

    const [email] = mailer.to('dock@acme.example');
    expect(email?.subject).toBe(`Delivered: load ${load.loadNumber}, Columbus, OH to Chicago, IL`);
    expect(email?.text).toContain('This address is on the Delivered alert list for Acme Foods');
    const match = email!.text.match(/Download proof of delivery: (https:\/\/\S+)/);
    expect(match).not.toBeNull();
    const url = new URL(match![1]!);
    expect(url.host).toBe(`${a.account.slug}.portal.test`);
    expect(url.pathname).toMatch(/^\/pod\/[A-Za-z0-9_-]{43}$/);

    // The carrier has not sent the POD yet.
    tms.documents.set(load.tmsLoadId, [
      {
        id: 'rc1',
        type: 'RATE_CONFIRMATION',
        fileName: 'rate.pdf',
        contentType: 'application/pdf',
      },
    ]);
    const early = await on(app, a.account.slug).get(url.pathname);
    expect(early.status).toBe(404);
    expect(early.text).toContain('is not available yet');
    expect(early.text).not.toContain('rate.pdf');

    tms.documents.set(load.tmsLoadId, [
      {
        id: 'rc1',
        type: 'RATE_CONFIRMATION',
        fileName: 'rate.pdf',
        contentType: 'application/pdf',
      },
      { id: 'pod1', type: 'POD', fileName: 'pod.pdf', contentType: 'application/pdf' },
    ]);
    const ok = await on(app, a.account.slug).get(url.pathname);
    expect(ok.status).toBe(200);
    expect(ok.headers['content-disposition']).toContain('pod.pdf');
    expect(ok.headers['cache-control']).toBe('private, no-store');
    expect(Buffer.from(ok.body).toString()).toContain('POD');

    // Another account's subdomain does not know the link.
    const elsewhere = await on(app, b.account.slug).get(url.pathname);
    expect(elsewhere.status).toBe(404);
    expect(elsewhere.text).toContain('Link not valid');

    // Expired links stop working.
    await prisma.documentLink.updateMany({
      where: { shipmentId: load.id },
      data: { expiresAt: minutesAgo(1) },
    });
    const expired = await on(app, a.account.slug).get(url.pathname);
    expect(expired.status).toBe(410);

    // A deactivated account's links go to the plain "Portal not found" page.
    await prisma.documentLink.updateMany({
      where: { shipmentId: load.id },
      data: { expiresAt: new Date(now.getTime() + 60 * MIN) },
    });
    await prisma.account.update({ where: { id: a.account.id }, data: { status: 'INACTIVE' } });
    const off = await on(app, a.account.slug).get(url.pathname);
    expect(off.status).toBe(404);
    expect(off.text).toContain('Portal not found');
  });

  it('cannot be turned into a rate confirmation or invoice download', async () => {
    const a = await setup();
    const load = await createShipment(a.account.id, { status: 'DELIVERED', deliveredAt: now });
    tms.documents.set(load.tmsLoadId, [
      {
        id: 'rc1',
        type: 'RATE_CONFIRMATION',
        fileName: 'rate.pdf',
        contentType: 'application/pdf',
      },
      { id: 'inv1', type: 'INVOICE', fileName: 'invoice.pdf', contentType: 'application/pdf' },
    ]);
    const { createDocumentLink } = await import('./document-links');
    for (const documentType of ['RATE_CONFIRMATION', 'INVOICE']) {
      const token = await createDocumentLink(prisma, {
        accountId: a.account.id,
        shipmentId: load.id,
        documentType,
        expiresAt: new Date(now.getTime() + 60 * MIN),
      });
      const res = await on(app, a.account.slug).get(`/pod/${token}`);
      expect(res.status).toBe(404);
      expect(res.text).not.toContain('rate.pdf');
      expect(res.text).not.toContain('invoice.pdf');
    }
    expect((await on(app, a.account.slug).get('/pod/not-a-token')).status).toBe(404);
  });
});
