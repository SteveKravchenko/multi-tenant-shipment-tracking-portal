import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../db/prisma';
import { buildTestApp } from '../../test/app';
import { createAccount, createCode, createShipment, createUser, uniq } from '../../test/factories';
import { admin, on, passwordHash, PASSWORD, signIn, staffSignIn } from '../../test/http';

afterAll(() => prisma.$disconnect());

const { app } = buildTestApp();
let staff: string;
const asStaff = () => admin(app, staff);

beforeAll(async () => {
  staff = await staffSignIn(app, 'pat.ops');
});

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 1, 2, 3]);

const newAccount = (overrides: Record<string, unknown> = {}) => ({
  name: 'Acme Foods',
  slug: uniq('acme-'),
  accentColor: '#0F766E',
  timeZone: 'America/Chicago',
  invoicesEnabled: false,
  ...overrides,
});

describe('creating accounts', () => {
  it('creates an account whose portal is branded right away (acceptance 1)', async () => {
    const input = newAccount();
    const res = await asStaff().post('/api/accounts').send(input);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      name: 'Acme Foods',
      slug: input.slug,
      status: 'ACTIVE',
      accentColor: '#0f766e',
      timeZone: 'America/Chicago',
      invoicesEnabled: false,
      portalUrl: `https://${input.slug}.portal.test`,
      codes: [],
      users: { active: 0, invited: 0, deactivated: 0 },
    });
    const branding = await on(app, input.slug).get('/api/branding');
    expect(branding.status).toBe(200);
    expect(branding.body).toMatchObject({ name: 'Acme Foods', accentColor: '#0f766e' });
  });

  it('explains what is wrong with a subdomain, color or time zone', async () => {
    const res = await asStaff()
      .post('/api/accounts')
      .send(newAccount({ slug: 'admin', accentColor: '#ffff00', timeZone: 'Mars/Base' }));
    expect(res.status).toBe(400);
    const byField = Object.fromEntries(
      res.body.fields.map((f: { path: string; message: string }) => [f.path, f.message]),
    );
    expect(byField.slug).toMatch(/reserved/);
    expect(byField.accentColor).toMatch(/Contrast with white text is 1\.07:1/);
    expect(byField.timeZone).toMatch(/time zone/);
  });

  it('refuses a subdomain that is taken, and says so before submitting', async () => {
    const existing = await createAccount();
    const res = await asStaff()
      .post('/api/accounts')
      .send(newAccount({ slug: existing.slug }));
    expect(res.status).toBe(409);
    const check = await asStaff().get(`/api/accounts/slug-check?slug=${existing.slug}`);
    expect(check.body).toMatchObject({ available: false });
    const free = await asStaff().get(`/api/accounts/slug-check?slug=${uniq('free-')}`);
    expect(free.body.available).toBe(true);
    const bad = await asStaff().get('/api/accounts/slug-check?slug=-bad');
    expect(bad.body).toMatchObject({ available: false, reason: expect.stringMatching(/hyphen/) });
  });

  it('records who created the account', async () => {
    const res = await asStaff().post('/api/accounts').send(newAccount());
    const history = await asStaff().get(`/api/accounts/${res.body.id}/history`);
    expect(history.body.items[0]).toMatchObject({
      action: 'account.created',
      actorType: 'STAFF',
      actorEmail: 'pat.ops@buckeyefreight.test',
    });
  });
});

describe('editing accounts', () => {
  it('updates branding and settings, and logs exactly what changed', async () => {
    const account = await createAccount();
    const res = await asStaff()
      .patch(`/api/accounts/${account.id}`)
      .send({ name: 'Acme Foods Inc', accentColor: '#9f1239', invoicesEnabled: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: 'Acme Foods Inc', accentColor: '#9f1239' });
    expect((await on(app, account.slug).get('/api/branding')).body.accentColor).toBe('#9f1239');

    const history = await asStaff().get(`/api/accounts/${account.id}/history`);
    expect(history.body.items[0]).toMatchObject({
      action: 'account.updated',
      summary: 'Changed name, accent color',
      details: {
        changes: {
          name: { from: account.name, to: 'Acme Foods Inc' },
          accentColor: { from: '#1d4ed8', to: '#9f1239' },
        },
      },
    });
  });

  it('never changes the subdomain', async () => {
    const account = await createAccount();
    const res = await asStaff()
      .patch(`/api/accounts/${account.id}`)
      .send({ slug: uniq('new-') });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/subdomain cannot be changed/);
  });

  it('refuses unreadable accent colors on edit too', async () => {
    const account = await createAccount();
    const res = await asStaff()
      .patch(`/api/accounts/${account.id}`)
      .send({ accentColor: '#fde047' });
    expect(res.status).toBe(400);
  });

  it('answers 404 for unknown and malformed account ids', async () => {
    expect((await asStaff().get('/api/accounts/00000000-0000-4000-8000-000000000000')).status).toBe(
      404,
    );
    expect((await asStaff().get('/api/accounts/not-a-uuid')).status).toBe(404);
  });
});

describe('logos', () => {
  it('stores an uploaded logo and shows it on the portal', async () => {
    const account = await createAccount();
    const res = await asStaff()
      .put(`/api/accounts/${account.id}/logo`)
      .set('Content-Type', 'image/png')
      .send(PNG);
    expect(res.status).toBe(200);
    expect(res.body.logoUrl).toMatch(new RegExp(`^/api/accounts/${account.id}/logo\\?v=\\d+$`));

    const branding = await on(app, account.slug).get('/api/branding');
    expect(branding.body.logoUrl).toMatch(/^\/api\/branding\/logo\?v=\d+$/);
    const served = await on(app, account.slug).get('/api/branding/logo');
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toBe('image/png');
    expect(Buffer.from(served.body).equals(PNG)).toBe(true);

    const preview = await asStaff().get(`/api/accounts/${account.id}/logo`);
    expect(preview.status).toBe(200);
  });

  it('removes scripts from SVG logos', async () => {
    const account = await createAccount();
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="9" height="9"/></svg>';
    await asStaff()
      .put(`/api/accounts/${account.id}/logo`)
      .set('Content-Type', 'image/svg+xml')
      .send(svg);
    const served = await on(app, account.slug).get('/api/branding/logo');
    expect(served.headers['content-type']).toMatch(/image\/svg\+xml/);
    expect(String(served.body)).not.toMatch(/script/);
  });

  it('refuses files that are not PNG, JPG or SVG, and files over 1 MB', async () => {
    const account = await createAccount();
    const gif = await asStaff()
      .put(`/api/accounts/${account.id}/logo`)
      .set('Content-Type', 'image/gif')
      .send(Buffer.from('GIF89a........'));
    expect(gif.status).toBe(400);
    const big = await asStaff()
      .put(`/api/accounts/${account.id}/logo`)
      .set('Content-Type', 'image/png')
      .send(Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]));
    expect(big.status).toBe(413);
    expect(big.body.message).toBe('The logo must be 1 MB or smaller.');
  });

  it('removes a logo', async () => {
    const account = await createAccount();
    await asStaff()
      .put(`/api/accounts/${account.id}/logo`)
      .set('Content-Type', 'image/png')
      .send(PNG);
    const res = await asStaff().delete(`/api/accounts/${account.id}/logo`);
    expect(res.body.logoUrl).toBeNull();
    expect((await on(app, account.slug).get('/api/branding/logo')).status).toBe(404);
  });
});

describe('deactivating and reactivating (acceptance 8)', () => {
  it('blocks sign-ins and signs everyone out; reactivation restores access with the same passwords', async () => {
    const account = await createAccount();
    const user = await createUser(account.id, { passwordHash: await passwordHash() });
    const cookie = await signIn(app, account.slug, user.email);
    expect((await on(app, account.slug, cookie).get('/api/shipments')).status).toBe(200);

    const off = await asStaff().post(`/api/accounts/${account.id}/deactivate`);
    expect(off.body.status).toBe('INACTIVE');
    expect(await prisma.session.count({ where: { accountId: account.id } })).toBe(0);
    expect((await on(app, account.slug, cookie).get('/api/shipments')).status).toBe(404);
    const signInAttempt = await on(app, account.slug)
      .post('/api/auth/sign-in')
      .send({ email: user.email, password: PASSWORD });
    expect(signInAttempt.status).toBe(404);
    expect((await on(app, account.slug).get('/api/branding')).status).toBe(404);

    const on2 = await asStaff().post(`/api/accounts/${account.id}/reactivate`);
    expect(on2.body.status).toBe('ACTIVE');
    expect((await on(app, account.slug).get('/api/branding')).status).toBe(200);
    const again = await signIn(app, account.slug, user.email);
    expect((await on(app, account.slug, again).get('/api/shipments')).status).toBe(200);

    const history = await asStaff().get(`/api/accounts/${account.id}/history`);
    expect(history.body.items.map((e: { action: string }) => e.action).slice(0, 2)).toEqual([
      'account.reactivated',
      'account.deactivated',
    ]);
  });
});

describe('account list', () => {
  it('shows codes, users, recent shipments and the last sign-in, and finds accounts by name, slug or code', async () => {
    const account = await createAccount({ name: `Initech ${uniq()}` });
    const code = await createCode(account.id);
    const lastSignInAt = new Date('2026-12-17T14:30:00.000Z');
    await createUser(account.id, { status: 'ACTIVE', lastSignInAt });
    await createUser(account.id, {
      status: 'ACTIVE',
      lastSignInAt: new Date('2026-11-02T10:00:00.000Z'),
    });
    await createUser(account.id, { status: 'INVITED' });
    await createUser(account.id, { status: 'DEACTIVATED' });
    await createShipment(account.id);
    await createShipment(account.id);
    await createShipment(account.id, {
      pickupAppointmentStart: new Date(Date.now() - 45 * 24 * 3600 * 1000),
    });

    for (const q of [account.name.slice(0, 12), account.slug, code.code.toLowerCase()]) {
      const res = await asStaff().get(`/api/accounts?q=${encodeURIComponent(q)}`);
      const item = res.body.items.find((a: { id: string }) => a.id === account.id);
      expect(item, q).toMatchObject({
        codes: [{ code: code.code }],
        activeUsers: 2,
        invitedUsers: 1,
        shipments: 3,
        shipmentsLast30Days: 2,
        lastCustomerSignInAt: lastSignInAt.toISOString(),
      });
    }
    const detail = await asStaff().get(`/api/accounts/${account.id}`);
    expect(detail.body).toMatchObject({
      users: { active: 2, invited: 1, deactivated: 1 },
      shipments: 3,
      shipmentsLast30Days: 2,
      lastCustomerSignInAt: lastSignInAt.toISOString(),
    });
    const inactive = await asStaff().get('/api/accounts?status=INACTIVE');
    expect(inactive.body.items.every((a: { status: string }) => a.status === 'INACTIVE')).toBe(
      true,
    );
  });
});
