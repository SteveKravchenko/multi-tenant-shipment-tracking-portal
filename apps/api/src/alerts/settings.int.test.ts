import { type Account, type User } from '../generated/prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../db/prisma';
import { buildTestApp } from '../../test/app';
import { createAccount, createUser, uniq } from '../../test/factories';
import { admin, on, passwordHash, signIn, staffSignIn } from '../../test/http';

afterAll(() => prisma.$disconnect());

const { app } = buildTestApp();

let account: Account;
let dana: User; // admin
let sam: User; // user
let cookie: string;
let staff: string;
const asDana = () => on(app, account.slug, cookie);

beforeAll(async () => {
  staff = await staffSignIn(app, 'alerts.ops');
});

beforeEach(async () => {
  account = await createAccount();
  dana = await createUser(account.id, {
    email: `${uniq('dana')}@acme.example`,
    role: 'CUSTOMER_ADMIN',
    passwordHash: await passwordHash(),
  });
  sam = await createUser(account.id, {
    email: `${uniq('sam')}@acme.example`,
    passwordHash: await passwordHash(),
  });
  cookie = await signIn(app, account.slug, dana.email);
});

describe('customer admins', () => {
  it('start with every alert off and can pick from the account’s users', async () => {
    const res = await asDana().get('/api/alerts');
    expect(res.status).toBe(200);
    expect(
      res.body.items.map((i: { event: string; enabled: boolean }) => [i.event, i.enabled]),
    ).toEqual([
      ['PICKED_UP', false],
      ['LATE', false],
      ['DELIVERED', false],
    ]);
    expect(res.body.items[2]).toMatchObject({
      label: 'Delivered',
      recipientUserIds: [],
      externalEmails: [],
    });
    expect(res.body.users.map((u: { id: string }) => u.id).sort()).toEqual(
      [dana.id, sam.id].sort(),
    );
  });

  it('turn an alert on for users and outside addresses (acceptance 7)', async () => {
    const res = await asDana()
      .put('/api/alerts/delivered')
      .send({
        enabled: true,
        recipientUserIds: [sam.id, sam.id],
        externalEmails: [' Dock@Acme.example ', 'dock@acme.example'],
      });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      event: 'DELIVERED',
      enabled: true,
      recipientUserIds: [sam.id],
      externalEmails: ['dock@acme.example'],
      updatedBy: dana.email,
    });
    const again = await asDana().get('/api/alerts');
    expect(again.body.items[2].enabled).toBe(true);

    const [event] = await prisma.auditEvent.findMany({ where: { accountId: account.id } });
    expect(event).toMatchObject({
      action: 'alerts.updated',
      actorType: 'CUSTOMER',
      actorEmail: dana.email,
      summary: 'Turned on the Delivered alert (2 recipients)',
    });

    await asDana()
      .put('/api/alerts/DELIVERED')
      .send({ enabled: false, recipientUserIds: [sam.id], externalEmails: [] });
    const events = await prisma.auditEvent.findMany({
      where: { accountId: account.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(events.map((e) => e.summary)).toEqual([
      'Turned on the Delivered alert (2 recipients)',
      'Turned off the Delivered alert',
    ]);
  });

  it('record when an alert was turned on, so older events are never emailed', async () => {
    const setting = () =>
      prisma.alertSetting.findUniqueOrThrow({
        where: { accountId_event: { accountId: account.id, event: 'LATE' } },
      });
    const body = { enabled: true, recipientUserIds: [sam.id], externalEmails: [] };
    const before = Date.now();
    await asDana().put('/api/alerts/LATE').send(body).expect(200);
    const on = (await setting()).enabledAt!;
    expect(on.getTime()).toBeGreaterThanOrEqual(before - 5_000);

    // Changing recipients keeps the original time.
    await asDana()
      .put('/api/alerts/LATE')
      .send({ ...body, recipientUserIds: [sam.id, dana.id] })
      .expect(200);
    expect((await setting()).enabledAt).toEqual(on);

    await asDana()
      .put('/api/alerts/LATE')
      .send({ ...body, enabled: false })
      .expect(200);
    expect((await setting()).enabledAt).toBeNull();
  });

  it('cannot send an account’s alerts to another account’s users', async () => {
    const other = await createAccount();
    const outsider = await createUser(other.id, { passwordHash: await passwordHash() });
    const res = await asDana()
      .put('/api/alerts/PICKED_UP')
      .send({ enabled: true, recipientUserIds: [outsider.id, sam.id], externalEmails: [] });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Some recipients are not users of this account.');
    expect(await prisma.alertSetting.count({ where: { accountId: account.id } })).toBe(0);
  });

  it('explain what is wrong with the recipients', async () => {
    const gone = await createUser(account.id, { status: 'DEACTIVATED' });
    const cases: Array<[Record<string, unknown>, number, string | RegExp]> = [
      [
        { enabled: true, recipientUserIds: [], externalEmails: [] },
        400,
        'Add at least one recipient, or turn this alert off.',
      ],
      [
        { enabled: true, recipientUserIds: [gone.id], externalEmails: [] },
        400,
        `${gone.email} is deactivated. Reactivate them or remove them from the list.`,
      ],
      [
        { enabled: true, recipientUserIds: [], externalEmails: ['dock at acme'] },
        400,
        'Some fields are not valid.',
      ],
      [
        {
          enabled: true,
          recipientUserIds: [],
          externalEmails: Array.from({ length: 21 }, (_, i) => `d${i}@acme.example`),
        },
        400,
        'Some fields are not valid.',
      ],
    ];
    for (const [body, status, message] of cases) {
      const res = await asDana().put('/api/alerts/LATE').send(body);
      expect(res.status, JSON.stringify(body)).toBe(status);
      expect(res.body.message).toMatch(message);
    }
    const invalid = await asDana()
      .put('/api/alerts/LATE')
      .send({ enabled: true, recipientUserIds: [], externalEmails: ['dock at acme'] });
    expect(invalid.body.fields[0].message).toBe('dock at acme is not a valid email address.');
    // Off with nobody is fine.
    const off = await asDana()
      .put('/api/alerts/LATE')
      .send({ enabled: false, recipientUserIds: [], externalEmails: [] });
    expect(off.status).toBe(200);
    expect((await asDana().put('/api/alerts/ARRIVED').send({})).status).toBe(404);
  });

  it('are the only customers who can see or change alerts', async () => {
    expect((await on(app, account.slug).get('/api/alerts')).status).toBe(401);
    const samCookie = await signIn(app, account.slug, sam.email);
    const asSam = on(app, account.slug, samCookie);
    expect((await asSam.get('/api/alerts')).status).toBe(403);
    const put = await asSam
      .put('/api/alerts/DELIVERED')
      .send({ enabled: true, recipientUserIds: [sam.id], externalEmails: [] });
    expect(put.status).toBe(403);
  });

  it('change only their own account’s alerts', async () => {
    const other = await createAccount();
    await asDana()
      .put('/api/alerts/DELIVERED')
      .send({ enabled: true, recipientUserIds: [dana.id], externalEmails: [] });
    const theirs = await admin(app, staff).get(`/api/accounts/${other.id}/alerts`);
    expect(theirs.body.items.every((i: { enabled: boolean }) => !i.enabled)).toBe(true);
  });
});

describe('staff', () => {
  it('see and change any account’s alerts, recorded in its history', async () => {
    const res = await admin(app, staff)
      .put(`/api/accounts/${account.id}/alerts/PICKED_UP`)
      .send({ enabled: true, recipientUserIds: [dana.id], externalEmails: ['ops@acme.example'] });
    expect(res.status).toBe(200);
    const list = await admin(app, staff).get(`/api/accounts/${account.id}/alerts`);
    expect(list.body.items[0]).toMatchObject({
      event: 'PICKED_UP',
      enabled: true,
      recipientUserIds: [dana.id],
      externalEmails: ['ops@acme.example'],
    });
    const [event] = await prisma.auditEvent.findMany({ where: { accountId: account.id } });
    expect(event).toMatchObject({
      actorType: 'STAFF',
      actorEmail: 'alerts.ops@buckeyefreight.test',
    });
    // The customer admin sees the same settings.
    expect((await asDana().get('/api/alerts')).body.items[0].enabled).toBe(true);
  });

  it('cannot use another account’s user as a recipient either', async () => {
    const other = await createAccount();
    const outsider = await createUser(other.id);
    const res = await admin(app, staff)
      .put(`/api/accounts/${account.id}/alerts/LATE`)
      .send({ enabled: true, recipientUserIds: [outsider.id], externalEmails: [] });
    expect(res.status).toBe(400);
  });
});
