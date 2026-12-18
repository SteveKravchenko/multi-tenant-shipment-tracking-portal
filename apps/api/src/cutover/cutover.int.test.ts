import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../db/prisma';
import { buildTestApp, LEGACY_HOST } from '../../test/app';
import { createAccount, createShipment, createUser, uniq } from '../../test/factories';
import { on, passwordHash, signIn } from '../../test/http';
import {
  cutoverStatus,
  enableAlerts,
  importFirstCustomer,
  planCutover,
  verifyCutover,
} from './first-customer';
import { LEGACY_EXPORT_FORMAT, type LegacyExport, parseLegacyExport } from './legacy-export';

afterAll(() => prisma.$disconnect());

const { app, tms } = buildTestApp();

interface LegacyUser {
  email: string;
  name: string;
  role: 'admin' | 'user';
  password: string | null;
  active: boolean;
}

/**
 * A production-shaped export: 40 users with real bcrypt hashes as the legacy app stored them
 * (several cost factors and prefixes), one deactivated user, one who never set a password.
 */
async function legacyExport(slug: string, code: string) {
  const users: LegacyUser[] = Array.from({ length: 40 }, (_, i) => ({
    email: `${i === 0 ? 'Pat.Admin' : `user${i}`}@${slug}.example`,
    name: `Legacy User ${i}`,
    role: i < 2 ? 'admin' : 'user',
    password: i === 39 ? null : `legacy-pass-${i}-${uniq()}`,
    active: i !== 38,
  }));
  const prefixes = ['$2a$', '$2b$', '$2y$'];
  const hashed = await Promise.all(
    users.map(async (u, i) =>
      u.password
        ? (await bcrypt.hash(u.password, 4 + (i % 2))).replace(/^\$2b\$/, prefixes[i % 3]!)
        : null,
    ),
  );
  const data = parseLegacyExport(
    JSON.parse(
      JSON.stringify({
        format: LEGACY_EXPORT_FORMAT,
        exportedAt: '2026-12-18T05:00:00Z',
        account: {
          name: 'Buckeye Appliance Co.',
          slug,
          accentColor: '#1D4ED8',
          timeZone: 'America/New_York',
          invoicesEnabled: false,
          tmsCodes: [code.toLowerCase()],
        },
        users: users.map((u, i) => ({
          email: u.email,
          name: u.name,
          role: u.role,
          passwordHash: hashed[i],
          active: u.active,
          lastSignInAt: i < 10 ? '2026-12-17T15:00:00Z' : null,
        })),
        alerts: {
          PICKED_UP: { enabled: true, recipients: [users[0]!.email, 'ops@buckeye.example'] },
          LATE: { enabled: false, recipients: [] },
          DELIVERED: {
            enabled: true,
            recipients: [users[5]!.email, 'Dock@Buckeye.example', users[38]!.email],
          },
        },
      }),
    ),
  );
  return { data, users };
}

describe('moving the first customer', () => {
  const slug = uniq('first-');
  const code = uniq('FIRST').toUpperCase();
  let data: LegacyExport;
  let users: LegacyUser[];
  let accountId: string;

  beforeAll(async () => {
    tms.customers.set(code, 'Buckeye Appliance Co.');
    ({ data, users } = await legacyExport(slug, code));
  });

  it('checks the export without writing anything', async () => {
    const plan = await planCutover(prisma, tms, data);
    expect(plan.problems).toEqual([]);
    expect(plan.account).toMatchObject({ slug, accentColor: '#1d4ed8' });
    expect(plan.codes).toEqual([
      { code, tmsCustomerName: 'Buckeye Appliance Co.', loadHistory: true },
    ]);
    expect(plan.users).toHaveLength(40);
    expect(plan.notes.join('\n')).toContain('never set a password');
    expect(plan.notes.join('\n')).toContain(`${users[38]!.email} is deactivated`);
    expect(await prisma.account.findUnique({ where: { slug } })).toBeNull();
  });

  it('rolls a dry run back completely', async () => {
    const result = await importFirstCustomer(prisma, tms, data, { dryRun: true });
    expect(result.saved).toBe(false);
    expect(await prisma.account.findUnique({ where: { slug } })).toBeNull();
    expect(await prisma.tmsCode.findUnique({ where: { code } })).toBeNull();
  });

  it('imports the account, code, users and alert recipients with alerts off', async () => {
    const result = await importFirstCustomer(prisma, tms, data);
    expect(result.saved).toBe(true);
    accountId = result.accountId;

    const account = await prisma.account.findUniqueOrThrow({
      where: { slug },
      include: { users: true, tmsCodes: true, alertSettings: true },
    });
    expect(account).toMatchObject({
      name: 'Buckeye Appliance Co.',
      status: 'ACTIVE',
      invoicesEnabled: false,
    });
    expect(account.tmsCodes).toEqual([
      expect.objectContaining({ code, backfillStatus: 'PENDING', addedBy: 'cutover' }),
    ]);
    expect(account.users).toHaveLength(40);
    const status = (s: string) => account.users.filter((u) => u.status === s).length;
    expect([status('ACTIVE'), status('INVITED'), status('DEACTIVATED')]).toEqual([38, 1, 1]);
    expect(account.users.find((u) => u.email === `pat.admin@${slug}.example`)).toMatchObject({
      role: 'CUSTOMER_ADMIN',
    });
    expect(account.alertSettings.every((s) => !s.enabled)).toBe(true);

    const history = await prisma.auditEvent.findMany({
      where: { accountId },
      orderBy: { createdAt: 'asc' },
    });
    expect(history.map((h) => h.action)).toEqual([
      'account.created',
      'code.added',
      'users.imported',
      'alerts.imported',
    ]);
    expect(history[2]!.summary).toBe(
      'Imported 40 users from the legacy portal (38 active, 1 without a password, 1 deactivated)',
    );
    expect(await verifyCutover(prisma, data)).toEqual([]);
  });

  it('lets every active user sign in at the new subdomain with their current password (acceptance 9)', async () => {
    for (const u of users.filter((x) => x.active && x.password)) {
      const res = await on(app, slug).post('/api/auth/sign-in').send({
        email: u.email,
        password: u.password,
      });
      expect(res.status, u.email).toBe(200);
    }
    // The deactivated user and the user without a password cannot.
    for (const u of [users[38]!, { ...users[39]!, password: 'anything-at-all' }]) {
      const res = await on(app, slug)
        .post('/api/auth/sign-in')
        .send({ email: u.email, password: u.password });
      expect(res.status).toBe(401);
    }
    // Their passwords do not work on another portal either (acceptance 4).
    const other = await createAccount();
    const res = await on(app, other.slug)
      .post('/api/auth/sign-in')
      .send({ email: users[0]!.email, password: users[0]!.password });
    expect(res.status).toBe(401);
    expect(res.body.message).toMatch(/wrong email or password/i);
  });

  it('refuses to import the same customer twice', async () => {
    const plan = await planCutover(prisma, tms, data);
    expect(plan.problems).toEqual([
      `Another account already uses the subdomain "${slug}".`,
      `TMS code ${code} already belongs to Buckeye Appliance Co..`,
    ]);
    await expect(importFirstCustomer(prisma, tms, data)).rejects.toThrow(/cannot run/);
  });

  it('turns alerts on only after the history load, and only those that were on', async () => {
    await expect(enableAlerts(prisma, data)).rejects.toThrow(/history load/);
    await prisma.tmsCode.update({ where: { code }, data: { backfillStatus: 'DONE' } });
    expect((await cutoverStatus(prisma, slug))?.historyLoaded).toBe(true);

    const now = new Date();
    expect(await enableAlerts(prisma, data, { now })).toEqual([
      'Turned on the Picked up alert (2 recipients)',
      'Turned on the Delivered alert (2 recipients)',
    ]);
    const settings = await prisma.alertSetting.findMany({ where: { accountId } });
    const byEvent = Object.fromEntries(settings.map((s) => [s.event, s]));
    expect(byEvent.PICKED_UP).toMatchObject({ enabled: true, enabledAt: now });
    expect(byEvent.LATE).toMatchObject({ enabled: false, enabledAt: null });
    expect(byEvent.DELIVERED).toMatchObject({
      enabled: true,
      externalEmails: ['dock@buckeye.example'],
    });
    // Running it again changes nothing.
    expect(await enableAlerts(prisma, data)).toEqual([]);
    expect(await verifyCutover(prisma, data)).toEqual([]);
  });

  it('reports differences after the fact', async () => {
    const pat = await prisma.user.findFirstOrThrow({
      where: { accountId, email: `pat.admin@${slug}.example` },
    });
    const original = pat.passwordHash;
    await prisma.user.update({
      where: { id: pat.id },
      data: { passwordHash: await passwordHash() },
    });
    expect(await verifyCutover(prisma, data)).toEqual([
      `pat.admin@${slug}.example: the password hash differs from the legacy one.`,
    ]);
    await prisma.user.update({ where: { id: pat.id }, data: { passwordHash: original } });
  });
});

describe('the export check', () => {
  it('lists every problem at once', async () => {
    const taken = await createAccount();
    const code = uniq('TAKEN').toUpperCase();
    await prisma.tmsCode.create({
      data: { code, accountId: taken.id, addedBy: 'test', backfillStatus: 'NOT_NEEDED' },
    });
    tms.customers.set(code, 'Someone Else');
    const { data } = await legacyExport(uniq('bad-'), code);
    data.account.slug = 'admin';
    data.account.accentColor = '#fde047';
    data.account.timeZone = 'Mars/Olympus';
    data.users[0]!.passwordHash = 'plaintext-password';
    data.users[1]!.role = 'user';
    data.users[2]!.email = data.users[3]!.email.toUpperCase();
    data.alerts.LATE = { enabled: true, recipients: ['not an email'] };

    const plan = await planCutover(prisma, tms, data);
    const text = plan.problems.join('\n');
    expect(text).toContain('Subdomain "admin"');
    expect(text).toContain('Accent color #fde047');
    expect(text).toContain('Unknown time zone "Mars/Olympus"');
    expect(text).toContain(`TMS code ${code} already belongs to ${taken.name}.`);
    expect(text).toContain('the password hash is not a bcrypt hash');
    expect(text).toContain('appears more than once');
    expect(text).toContain('No active admin with a password');
    expect(text).toContain('"not an email" is not a valid email address');
  });

  it('refuses a TMS code the TMS does not know', async () => {
    const { data } = await legacyExport(uniq('unknown-'), uniq('NOPE').toUpperCase());
    const plan = await planCutover(prisma, tms, data);
    expect(plan.problems.join('\n')).toContain('The TMS has no customer with code');
  });
});

describe('the old address', () => {
  it('redirects bookmarked shipment links, which then open by load number (acceptance 9)', async () => {
    const account = await createAccount({ slug: uniq('first-') });
    const other = await createAccount();
    const load = await createShipment(account.id, { loadNumber: uniq('48') });
    await createShipment(other.id, { loadNumber: uniq('77') });
    const user = await createUser(account.id, {
      email: `${uniq('pat')}@first.example`,
      passwordHash: await passwordHash(),
    });
    const { app: withRedirect } = buildTestApp({
      LEGACY_HOSTS: LEGACY_HOST,
      LEGACY_REDIRECT_SLUG: account.slug,
      LEGACY_REDIRECT_UNTIL: new Date(Date.now() + 182 * 86_400_000).toISOString(),
    });
    const path = `/shipments/${load.loadNumber}?tab=documents`;
    const res = await request(withRedirect).get(path).set('Host', LEGACY_HOST);
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe(`https://${account.slug}.portal.test${path}`);

    const cookie = await signIn(app, account.slug, user.email);
    const detail = await on(app, account.slug, cookie).get(`/api/shipments/${load.loadNumber}`);
    expect(detail.status).toBe(200);
    expect(detail.body.id).toBe(load.id);
    const byTmsId = await on(app, account.slug, cookie).get(`/api/shipments/${load.tmsLoadId}`);
    expect(byTmsId.body.id).toBe(load.id);

    // Another account's load number is still not found.
    const otherLoad = await prisma.shipment.findFirstOrThrow({ where: { accountId: other.id } });
    const hidden = await on(app, account.slug, cookie).get(
      `/api/shipments/${otherLoad.loadNumber}`,
    );
    expect(hidden.status).toBe(404);
  });
});
