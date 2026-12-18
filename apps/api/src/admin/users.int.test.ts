import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../db/prisma';
import { buildTestApp } from '../../test/app';
import { createAccount, createUser, uniq } from '../../test/factories';
import { admin, linkToken, on, PASSWORD, passwordHash, signIn, staffSignIn } from '../../test/http';

afterAll(() => prisma.$disconnect());

const { app, mailer, tasks } = buildTestApp();
let staff: string;
const asStaff = () => admin(app, staff);
const HOUR = 3600_000;

beforeAll(async () => {
  staff = await staffSignIn(app, 'pat.ops');
});

const email = (prefix = 'person') => `${uniq(prefix)}@customer.example`;

async function invite(accountId: string, body: Record<string, unknown>) {
  const res = await asStaff().post(`/api/accounts/${accountId}/users`).send(body);
  expect(res.status, res.text).toBe(201);
  return res;
}

function lastEmailTo(address: string) {
  const sent = mailer.to(address);
  expect(sent.length).toBeGreaterThan(0);
  return sent[sent.length - 1]!;
}

async function history(accountId: string) {
  return prisma.auditEvent.findMany({ where: { accountId }, orderBy: { createdAt: 'asc' } });
}

describe('inviting users', () => {
  it('invites a user with a branded email linking to the account’s own portal', async () => {
    const account = await createAccount({ name: 'Acme Foods', accentColor: '#0f766e' });
    const to = email('dana');
    const res = await invite(account.id, {
      email: `  ${to.toUpperCase()} `,
      name: 'Dana Reyes',
      role: 'CUSTOMER_ADMIN',
    });
    expect(res.body).toMatchObject({
      emailSent: true,
      user: { email: to, name: 'Dana Reyes', role: 'CUSTOMER_ADMIN', status: 'INVITED' },
    });

    const message = lastEmailTo(to);
    expect(message.subject).toBe('Your Acme Foods shipment tracking account');
    expect(message.fromName).toBe('Acme Foods shipment tracking');
    expect(message.text).toContain('Buckeye Freight invited you to track Acme Foods shipments');
    expect(message.text).toContain(`https://${account.slug}.portal.test/set-password#token=`);
    expect(message.text).toContain('This link works once and expires in 72 hours.');
    expect(message.html).toContain('#0f766e');

    const list = await asStaff().get(`/api/accounts/${account.id}/users`);
    expect(list.body.items).toHaveLength(1);
    const expires = new Date(list.body.items[0].invitationExpiresAt).getTime();
    expect(Math.abs(expires - Date.now() - 72 * HOUR)).toBeLessThan(60_000);

    const [event] = await history(account.id);
    expect(event).toMatchObject({
      action: 'user.invited',
      actorType: 'STAFF',
      actorEmail: 'pat.ops@buckeyefreight.test',
      summary: `Invited ${to} as admin`,
    });
  });

  it('acceptance 6: the invitation link works once, and not after 72 hours', async () => {
    const account = await createAccount();
    const first = email('once');
    await invite(account.id, { email: first });
    const token = linkToken(lastEmailTo(first).text);

    const stored = await prisma.passwordToken.findFirstOrThrow({
      where: { user: { email: first, accountId: account.id } },
    });
    expect(stored.purpose).toBe('INVITE');
    // Database and app clocks differ by milliseconds; the link lasts 72 hours either way.
    expect(
      Math.abs(stored.expiresAt.getTime() - stored.createdAt.getTime() - 72 * HOUR),
    ).toBeLessThan(5_000);

    const portal = on(app, account.slug);
    const used = await portal
      .post('/api/auth/set-password')
      .send({ token, password: 'a long new password' });
    expect(used.status).toBe(200);
    expect(used.body.user).toMatchObject({ email: first, role: 'CUSTOMER_USER' });
    const again = await portal
      .post('/api/auth/set-password')
      .send({ token, password: 'another password!' });
    expect(again.status).toBe(410);
    expect(again.body.message).toBe(
      'This link has expired or has already been used. Ask for a new one.',
    );
    // The password chosen through the link is the one that works.
    await signIn(app, account.slug, first, 'a long new password');

    const late = email('late');
    await invite(account.id, { email: late });
    const lateToken = linkToken(lastEmailTo(late).text);
    // 72 hours later, to the second.
    await prisma.passwordToken.updateMany({
      where: { user: { email: late, accountId: account.id } },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expired = await portal.post('/api/auth/password-link').send({ token: lateToken });
    expect(expired.status).toBe(410);
    const setLate = await portal
      .post('/api/auth/set-password')
      .send({ token: lateToken, password: 'a long new password' });
    expect(setLate.status).toBe(410);
    const user = await prisma.user.findFirstOrThrow({
      where: { email: late, accountId: account.id },
    });
    expect(user.status).toBe('INVITED');
    expect(user.passwordHash).toBeNull();
  });

  it('resending replaces the link: the old one stops working, the new one works', async () => {
    const account = await createAccount();
    const to = email('resend');
    const created = await invite(account.id, { email: to });
    const oldToken = linkToken(lastEmailTo(to).text);
    const res = await asStaff().post(
      `/api/accounts/${account.id}/users/${created.body.user.id}/resend-invitation`,
    );
    expect(res.status).toBe(200);
    expect(res.body.emailSent).toBe(true);
    const newToken = linkToken(lastEmailTo(to).text);
    expect(newToken).not.toBe(oldToken);

    const portal = on(app, account.slug);
    expect((await portal.post('/api/auth/password-link').send({ token: oldToken })).status).toBe(
      410,
    );
    expect((await portal.post('/api/auth/password-link').send({ token: newToken })).body).toEqual({
      purpose: 'INVITE',
      email: to,
    });
    expect((await history(account.id)).map((e) => e.action)).toEqual([
      'user.invited',
      'user.invite_resent',
    ]);
  });

  it('does not resend to someone who has already set a password', async () => {
    const account = await createAccount();
    const user = await createUser(account.id, { passwordHash: await passwordHash() });
    const res = await asStaff().post(
      `/api/accounts/${account.id}/users/${user.id}/resend-invitation`,
    );
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(`${user.email} has already set a password.`);
  });

  it('explains duplicate and invalid addresses', async () => {
    const account = await createAccount();
    const active = await createUser(account.id, { passwordHash: await passwordHash() });
    const gone = await createUser(account.id, { status: 'DEACTIVATED' });
    const invited = email('dup');
    await invite(account.id, { email: invited });

    const cases: Array<[string, string]> = [
      [active.email, `${active.email} already has access.`],
      [invited, `${invited} is already invited. Use "Resend invitation" to send a new link.`],
      [gone.email, `${gone.email} was deactivated. Reactivate them instead.`],
    ];
    for (const [address, message] of cases) {
      const res = await asStaff()
        .post(`/api/accounts/${account.id}/users`)
        .send({ email: address });
      expect(res.status, address).toBe(409);
      expect(res.body.message).toBe(message);
    }
    const bad = await asStaff()
      .post(`/api/accounts/${account.id}/users`)
      .send({ email: 'not-an-email', role: 'OWNER' });
    expect(bad.status).toBe(400);
    const paths = bad.body.fields.map((f: { path: string }) => f.path).sort();
    expect(paths).toEqual(['email', 'role']);
  });

  it('allows the same email in two accounts, as two separate users', async () => {
    const a = await createAccount();
    const b = await createAccount();
    const to = email('both');
    await invite(a.id, { email: to });
    await invite(b.id, { email: to });
    const links = mailer.to(to).map((m) => m.text);
    expect(links.at(-2)).toContain(`https://${a.slug}.portal.test/`);
    expect(links.at(-1)).toContain(`https://${b.slug}.portal.test/`);
    // A's link does not work on B's portal.
    const tokenA = linkToken(links.at(-2)!);
    expect(
      (await on(app, b.slug).post('/api/auth/password-link').send({ token: tokenA })).status,
    ).toBe(410);
  });

  it('sends nothing for a deactivated account (acceptance 8)', async () => {
    const account = await createAccount({ status: 'INACTIVE' });
    const invited = await createUser(account.id, { status: 'INVITED' });
    const active = await createUser(account.id, { passwordHash: await passwordHash() });
    const to = email('blocked');
    const sentBefore = mailer.sent.length;
    const message =
      'This account is deactivated. Reactivate it before sending emails to its users.';

    const res = await asStaff().post(`/api/accounts/${account.id}/users`).send({ email: to });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(message);
    const resend = await asStaff().post(
      `/api/accounts/${account.id}/users/${invited.id}/resend-invitation`,
    );
    expect(resend.status).toBe(409);
    const reset = await asStaff().post(
      `/api/accounts/${account.id}/users/${active.id}/send-password-reset`,
    );
    expect(reset.status).toBe(409);
    expect(mailer.sent.length).toBe(sentBefore);
    expect(await prisma.user.count({ where: { accountId: account.id, email: to } })).toBe(0);
  });

  it('keeps the invitation when the email cannot be sent, and says so', async () => {
    const account = await createAccount();
    const to = email('mailfail');
    const original = mailer.send.bind(mailer);
    mailer.send = () => Promise.reject(new Error('mail service unavailable'));
    try {
      const res = await asStaff().post(`/api/accounts/${account.id}/users`).send({ email: to });
      expect(res.status).toBe(201);
      expect(res.body.emailSent).toBe(false);
      expect(res.body.message).toMatch(/could not be sent/);
    } finally {
      mailer.send = original;
    }
    const user = await prisma.user.findFirstOrThrow({
      where: { accountId: account.id, email: to },
    });
    const resend = await asStaff().post(
      `/api/accounts/${account.id}/users/${user.id}/resend-invitation`,
    );
    expect(resend.body.emailSent).toBe(true);
    expect(mailer.to(to)).toHaveLength(1);
  });
});

describe('changing, deactivating and reactivating users', () => {
  it('deactivating signs the user out at once and blocks sign-in; reactivating restores it', async () => {
    const account = await createAccount();
    const user = await createUser(account.id, { passwordHash: await passwordHash() });
    const cookie = await signIn(app, account.slug, user.email);
    // An outstanding reset link must stop working too.
    await on(app, account.slug).post('/api/auth/forgot-password').send({ email: user.email });
    await tasks.drain();
    const resetToken = linkToken(lastEmailTo(user.email).text);

    const res = await asStaff().post(`/api/accounts/${account.id}/users/${user.id}/deactivate`);
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ status: 'DEACTIVATED' });
    expect((await on(app, account.slug, cookie).get('/api/auth/me')).status).toBe(401);
    const signInAgain = await on(app, account.slug)
      .post('/api/auth/sign-in')
      .send({ email: user.email, password: PASSWORD });
    expect(signInAgain.status).toBe(401);
    expect(signInAgain.body.message).toBe('Wrong email or password.');
    const reset = await on(app, account.slug)
      .post('/api/auth/set-password')
      .send({ token: resetToken, password: 'sneaky new password' });
    expect(reset.status).toBe(410);

    const back = await asStaff().post(`/api/accounts/${account.id}/users/${user.id}/reactivate`);
    expect(back.body.user).toMatchObject({ status: 'ACTIVE', deactivatedAt: null });
    await signIn(app, account.slug, user.email);

    expect((await history(account.id)).map((e) => [e.action, e.summary])).toEqual([
      ['user.deactivated', `Deactivated ${user.email}`],
      ['user.reactivated', `Reactivated ${user.email}`],
    ]);
  });

  it('deactivating cancels an invitation; reactivating puts it back to invited', async () => {
    const account = await createAccount();
    const to = email('cancel');
    const created = await invite(account.id, { email: to });
    const token = linkToken(lastEmailTo(to).text);
    const id = created.body.user.id;
    await asStaff().post(`/api/accounts/${account.id}/users/${id}/deactivate`);
    expect(
      (await on(app, account.slug).post('/api/auth/password-link').send({ token })).status,
    ).toBe(410);

    const back = await asStaff().post(`/api/accounts/${account.id}/users/${id}/reactivate`);
    expect(back.body.user.status).toBe('INVITED');
    // The cancelled link stays dead; a resend sends a working one.
    expect(
      (await on(app, account.slug).post('/api/auth/password-link').send({ token })).status,
    ).toBe(410);
    await asStaff().post(`/api/accounts/${account.id}/users/${id}/resend-invitation`);
    const fresh = linkToken(lastEmailTo(to).text);
    expect(
      (await on(app, account.slug).post('/api/auth/password-link').send({ token: fresh })).status,
    ).toBe(200);
    const summaries = (await history(account.id)).map((e) => e.summary);
    expect(summaries).toContain(`Cancelled the invitation for ${to}`);
  });

  it('changes role and name; the new role applies to the next request', async () => {
    const account = await createAccount();
    const user = await createUser(account.id, {
      role: 'CUSTOMER_ADMIN',
      passwordHash: await passwordHash(),
    });
    const cookie = await signIn(app, account.slug, user.email);
    expect((await on(app, account.slug, cookie).get('/api/team')).status).toBe(200);

    const res = await asStaff()
      .patch(`/api/accounts/${account.id}/users/${user.id}`)
      .send({ role: 'CUSTOMER_USER', name: 'Sam Ortiz' });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ role: 'CUSTOMER_USER', name: 'Sam Ortiz' });
    expect((await on(app, account.slug, cookie).get('/api/team')).status).toBe(403);
    expect((await on(app, account.slug, cookie).get('/api/auth/me')).body.user.role).toBe(
      'CUSTOMER_USER',
    );
    const [event] = await history(account.id);
    expect(event!.summary).toBe(`Made ${user.email} a user, renamed ${user.email}`);
  });

  it('lets staff demote or deactivate an account’s last admin', async () => {
    const account = await createAccount();
    const only = await createUser(account.id, {
      role: 'CUSTOMER_ADMIN',
      passwordHash: await passwordHash(),
    });
    const demote = await asStaff()
      .patch(`/api/accounts/${account.id}/users/${only.id}`)
      .send({ role: 'CUSTOMER_USER' });
    expect(demote.status).toBe(200);
    const other = await createUser(account.id, {
      role: 'CUSTOMER_ADMIN',
      passwordHash: await passwordHash(),
    });
    const off = await asStaff().post(`/api/accounts/${account.id}/users/${other.id}/deactivate`);
    expect(off.status).toBe(200);
  });

  it('sends a password reset link for an active user, or a fresh invitation for an invited one', async () => {
    const account = await createAccount();
    const user = await createUser(account.id, { passwordHash: await passwordHash() });
    const res = await asStaff().post(
      `/api/accounts/${account.id}/users/${user.id}/send-password-reset`,
    );
    expect(res.body).toMatchObject({ purpose: 'RESET', emailSent: true });
    expect(lastEmailTo(user.email).subject).toMatch(/Reset your .* tracking password/);
    const token = linkToken(lastEmailTo(user.email).text);
    const set = await on(app, account.slug)
      .post('/api/auth/set-password')
      .send({ token, password: 'brand new password' });
    expect(set.status).toBe(200);

    const invited = await createUser(account.id, { status: 'INVITED' });
    const again = await asStaff().post(
      `/api/accounts/${account.id}/users/${invited.id}/send-password-reset`,
    );
    expect(again.body.purpose).toBe('INVITE');
    expect(lastEmailTo(invited.email).subject).toMatch(/shipment tracking account/);
  });

  it('answers 404 for a user of another account, or a malformed id', async () => {
    const a = await createAccount();
    const b = await createAccount();
    const theirs = await createUser(b.id, { passwordHash: await passwordHash() });
    for (const [method, path] of [
      ['patch', `/api/accounts/${a.id}/users/${theirs.id}`],
      ['post', `/api/accounts/${a.id}/users/${theirs.id}/deactivate`],
      ['post', `/api/accounts/${a.id}/users/${theirs.id}/reactivate`],
      ['post', `/api/accounts/${a.id}/users/${theirs.id}/resend-invitation`],
      ['post', `/api/accounts/${a.id}/users/${theirs.id}/send-password-reset`],
      ['post', `/api/accounts/${a.id}/users/not-a-uuid/deactivate`],
    ] as const) {
      const res = await asStaff()[method](path).send({ role: 'CUSTOMER_ADMIN' });
      expect(res.status, path).toBe(404);
    }
    const after = await prisma.user.findUniqueOrThrow({ where: { id: theirs.id } });
    expect(after.status).toBe('ACTIVE');
    expect(after.role).toBe('CUSTOMER_USER');
  });
});
