import { type Account, type User } from '../generated/prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../db/prisma';
import { withTenant } from '../db/tenant';
import { buildTestApp } from '../../test/app';
import { createAccount, createUser, uniq } from '../../test/factories';
import { linkToken, on, passwordHash, signIn } from '../../test/http';
import { deactivateUser, updateUser } from '../users/service';

afterAll(() => prisma.$disconnect());

const { app, mailer } = buildTestApp();

let account: Account;
let dana: User; // admin
let sam: User; // user
let danaCookie: string;
const asDana = () => on(app, account.slug, danaCookie);

beforeEach(async () => {
  account = await createAccount({ name: 'Acme Foods' });
  dana = await createUser(account.id, {
    email: `${uniq('dana')}@acme.example`,
    name: 'Dana Reyes',
    role: 'CUSTOMER_ADMIN',
    passwordHash: await passwordHash(),
  });
  sam = await createUser(account.id, {
    email: `${uniq('sam')}@acme.example`,
    passwordHash: await passwordHash(),
  });
  danaCookie = await signIn(app, account.slug, dana.email);
});

describe('who can use the Team page', () => {
  it('is for the account’s admins only', async () => {
    expect((await on(app, account.slug).get('/api/team')).status).toBe(401);
    const samCookie = await signIn(app, account.slug, sam.email);
    const asSam = on(app, account.slug, samCookie);
    expect((await asSam.get('/api/team')).status).toBe(403);
    expect((await asSam.post('/api/team').send({ email: 'x@acme.example' })).status).toBe(403);
    expect((await asSam.post(`/api/team/${dana.id}/deactivate`)).status).toBe(403);

    const res = await asDana().get('/api/team');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.selfUserId).toBe(dana.id);
    expect(res.body.items.map((u: { email: string }) => u.email).sort()).toEqual(
      [dana.email, sam.email].sort(),
    );
  });

  it('never shows or changes another account’s users (acceptance 3)', async () => {
    const other = await createAccount();
    const theirs = await createUser(other.id, {
      role: 'CUSTOMER_ADMIN',
      passwordHash: await passwordHash(),
    });
    const list = await asDana().get('/api/team');
    expect(list.body.items.map((u: { id: string }) => u.id)).not.toContain(theirs.id);
    for (const [method, path] of [
      ['patch', `/api/team/${theirs.id}`],
      ['post', `/api/team/${theirs.id}/deactivate`],
      ['post', `/api/team/${theirs.id}/reactivate`],
      ['post', `/api/team/${theirs.id}/resend-invitation`],
    ] as const) {
      const res = await asDana()[method](path).send({ role: 'CUSTOMER_USER' });
      expect(res.status, path).toBe(404);
    }
    const after = await prisma.user.findUniqueOrThrow({ where: { id: theirs.id } });
    expect(after).toMatchObject({ status: 'ACTIVE', role: 'CUSTOMER_ADMIN' });
  });
});

describe('inviting', () => {
  it('invites a colleague, who sets a password and signs in (acceptance 6)', async () => {
    const to = `${uniq('kim')}@acme.example`;
    const res = await asDana().post('/api/team').send({ email: to, name: 'Kim Park' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      emailSent: true,
      user: { email: to, name: 'Kim Park', role: 'CUSTOMER_USER', status: 'INVITED' },
    });
    const [message] = mailer.to(to);
    expect(message!.text).toContain('Dana Reyes invited you to track Acme Foods shipments online.');
    const token = linkToken(message!.text);

    const set = await on(app, account.slug)
      .post('/api/auth/set-password')
      .send({ token, password: 'kims long password' });
    expect(set.status).toBe(200);
    await signIn(app, account.slug, to, 'kims long password');
    const reuse = await on(app, account.slug)
      .post('/api/auth/set-password')
      .send({ token, password: 'second attempt here' });
    expect(reuse.status).toBe(410);

    const team = await asDana().get('/api/team');
    const kim = team.body.items.find((u: { email: string }) => u.email === to);
    expect(kim).toMatchObject({ status: 'ACTIVE', invitationExpiresAt: null });

    const events = await prisma.auditEvent.findMany({ where: { accountId: account.id } });
    expect(events).toEqual([
      expect.objectContaining({
        action: 'user.invited',
        actorType: 'CUSTOMER',
        actorEmail: dana.email,
        summary: `Invited ${to} as user`,
      }),
    ]);
  });

  it('resends an invitation with a new link', async () => {
    const to = `${uniq('lee')}@acme.example`;
    const created = await asDana().post('/api/team').send({ email: to, role: 'CUSTOMER_ADMIN' });
    const res = await asDana().post(`/api/team/${created.body.user.id}/resend-invitation`);
    expect(res.status).toBe(200);
    const [first, second] = mailer.to(to);
    expect(linkToken(second!.text)).not.toBe(linkToken(first!.text));
  });
});

describe('roles and deactivation', () => {
  it('makes a user an admin, and back', async () => {
    const up = await asDana().patch(`/api/team/${sam.id}`).send({ role: 'CUSTOMER_ADMIN' });
    expect(up.body.user.role).toBe('CUSTOMER_ADMIN');
    const samCookie = await signIn(app, account.slug, sam.email);
    expect((await on(app, account.slug, samCookie).get('/api/team')).status).toBe(200);
    const down = await asDana().patch(`/api/team/${sam.id}`).send({ role: 'CUSTOMER_USER' });
    expect(down.body.user.role).toBe('CUSTOMER_USER');
    expect((await on(app, account.slug, samCookie).get('/api/team')).status).toBe(403);
  });

  it('does not let admins demote or deactivate themselves', async () => {
    const demote = await asDana().patch(`/api/team/${dana.id}`).send({ role: 'CUSTOMER_USER' });
    expect(demote.status).toBe(409);
    expect(demote.body.message).toBe('You cannot change your own role. Ask another admin.');
    const off = await asDana().post(`/api/team/${dana.id}/deactivate`);
    expect(off.status).toBe(409);
    expect(off.body.message).toBe('You cannot deactivate yourself. Ask another admin.');
    // Renaming yourself is fine.
    const rename = await asDana().patch(`/api/team/${dana.id}`).send({ name: 'Dana R.' });
    expect(rename.body.user.name).toBe('Dana R.');
  });

  it('deactivates a user, signing them out at once; reactivation restores access', async () => {
    const samCookie = await signIn(app, account.slug, sam.email);
    const off = await asDana().post(`/api/team/${sam.id}/deactivate`);
    expect(off.body.user.status).toBe('DEACTIVATED');
    expect((await on(app, account.slug, samCookie).get('/api/shipments')).status).toBe(401);
    const back = await asDana().post(`/api/team/${sam.id}/reactivate`);
    expect(back.body.user.status).toBe('ACTIVE');
    await signIn(app, account.slug, sam.email);
  });

  it('never leaves the account without an active admin', async () => {
    // Customers can only reach this rule through the service (the self rule comes first in
    // the API), so call it the way a customer request would, as someone who is not an admin.
    const asCustomer = {
      actor: { type: 'CUSTOMER' as const, email: sam.email },
      selfUserId: sam.id,
      displayName: sam.email,
    };
    const ref = { id: account.id, status: 'ACTIVE' as const };
    const message =
      'Each account needs at least one active admin. Make someone else an admin first.';
    await expect(
      withTenant(account.id, (tx) => deactivateUser(tx, ref, dana.id, asCustomer)),
    ).rejects.toThrow(message);
    await expect(
      withTenant(account.id, (tx) =>
        updateUser(tx, ref, dana.id, { role: 'CUSTOMER_USER' }, asCustomer),
      ),
    ).rejects.toThrow(message);
  });

  it('two admins demoting each other at the same moment cannot both succeed', async () => {
    const lee = await createUser(account.id, {
      role: 'CUSTOMER_ADMIN',
      passwordHash: await passwordHash(),
    });
    const actor = (u: User) => ({
      actor: { type: 'CUSTOMER' as const, email: u.email },
      selfUserId: u.id,
      displayName: u.email,
    });
    const ref = { id: account.id, status: 'ACTIVE' as const };
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

    // Dana's change holds its transaction open while Lee's starts.
    const first = withTenant(account.id, async (tx) => {
      const user = await updateUser(tx, ref, lee.id, { role: 'CUSTOMER_USER' }, actor(dana));
      await sleep(300);
      return user;
    });
    await sleep(50);
    const second = withTenant(account.id, (tx) =>
      updateUser(tx, ref, dana.id, { role: 'CUSTOMER_USER' }, actor(lee)),
    );
    const [a, b] = await Promise.allSettled([first, second]);
    expect(a.status).toBe('fulfilled');
    expect(b.status).toBe('rejected');
    expect((b as PromiseRejectedResult).reason.message).toMatch(/at least one active admin/);
    const admins = await prisma.user.findMany({
      where: { accountId: account.id, role: 'CUSTOMER_ADMIN', status: 'ACTIVE' },
    });
    expect(admins.map((u) => u.id)).toEqual([dana.id]);
  });
});
