import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../db/prisma';
import { createAccount, createUser, uniq } from '../../test/factories';
import { buildTestApp } from '../../test/app';
import { on, PASSWORD, passwordHash, sessionCookie, signIn } from '../../test/http';

afterAll(() => prisma.$disconnect());

const { app, mailer, tasks } = buildTestApp();

beforeEach(() => mailer.clear());

async function setup() {
  const acme = await createAccount();
  const globex = await createAccount();
  const alice = await createUser(acme.id, {
    email: `${uniq('alice')}@acme.example`,
    passwordHash: await passwordHash(),
  });
  const bob = await createUser(globex.id, {
    email: `${uniq('bob')}@globex.example`,
    passwordHash: await passwordHash(),
  });
  return { acme, globex, alice, bob };
}

function linkToken(text: string): string {
  const m = text.match(/#token=([A-Za-z0-9_-]+)/);
  if (!m) throw new Error('no link in email');
  return decodeURIComponent(m[1]!);
}

describe('sign-in', () => {
  it('signs in and sets a host-only, Secure, HttpOnly __Host- cookie', async () => {
    const { acme, alice } = await setup();
    const res = await on(app, acme.slug)
      .post('/api/auth/sign-in')
      .send({ email: alice.email.toUpperCase(), password: PASSWORD });
    expect(res.status).toBe(200);
    const raw = (res.headers['set-cookie'] as unknown as string[])[0]!;
    expect(raw).toMatch(/^__Host-portal_session=/);
    expect(raw).toMatch(/; Path=\//);
    expect(raw).toMatch(/; HttpOnly/);
    expect(raw).toMatch(/; Secure/);
    expect(raw).toMatch(/; SameSite=Lax/);
    expect(raw).not.toMatch(/Domain=/i);

    const me = await on(app, acme.slug, sessionCookie(res)).get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(alice.email);
    expect(me.body.account.slug).toBe(acme.slug);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const { acme, alice } = await setup();
    const wrong = await on(app, acme.slug)
      .post('/api/auth/sign-in')
      .send({ email: alice.email, password: 'not the password' });
    const unknown = await on(app, acme.slug)
      .post('/api/auth/sign-in')
      .send({ email: 'nobody@acme.example', password: PASSWORD });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual({
      error: 'invalid_credentials',
      message: 'Wrong email or password.',
    });
    expect(unknown.body).toEqual(wrong.body);
  });

  it('refuses a user of one account at another account’s subdomain with the usual message', async () => {
    const { globex, alice } = await setup();
    const res = await on(app, globex.slug)
      .post('/api/auth/sign-in')
      .send({ email: alice.email, password: PASSWORD });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'invalid_credentials', message: 'Wrong email or password.' });
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('ignores a session cookie replayed at another account’s subdomain', async () => {
    const { acme, globex, alice } = await setup();
    const cookie = await signIn(app, acme.slug, alice.email);
    const res = await on(app, globex.slug, cookie).get('/api/auth/me');
    expect(res.status).toBe(401);
    // ...and the session still works where it belongs.
    expect((await on(app, acme.slug, cookie).get('/api/auth/me')).status).toBe(200);
  });

  it('refuses invited (no password yet) and deactivated users with the usual message', async () => {
    const { acme } = await setup();
    const invited = await createUser(acme.id, { status: 'INVITED' });
    const gone = await createUser(acme.id, {
      status: 'DEACTIVATED',
      passwordHash: await passwordHash(),
    });
    for (const u of [invited, gone]) {
      const res = await on(app, acme.slug)
        .post('/api/auth/sign-in')
        .send({ email: u.email, password: PASSWORD });
      expect(res.status).toBe(401);
      expect(res.body.message).toBe('Wrong email or password.');
    }
  });

  it('ends existing sessions when a user is deactivated', async () => {
    const { acme, alice } = await setup();
    const cookie = await signIn(app, acme.slug, alice.email);
    await prisma.user.update({ where: { id: alice.id }, data: { status: 'DEACTIVATED' } });
    expect((await on(app, acme.slug, cookie).get('/api/auth/me')).status).toBe(401);
  });

  it('shows "Portal not found" for sign-in on an inactive account', async () => {
    const { acme, alice } = await setup();
    await prisma.account.update({ where: { id: acme.id }, data: { status: 'INACTIVE' } });
    const res = await on(app, acme.slug)
      .post('/api/auth/sign-in')
      .send({ email: alice.email, password: PASSWORD });
    expect(res.status).toBe(404);
  });

  it('signs out and the old cookie stops working', async () => {
    const { acme, alice } = await setup();
    const cookie = await signIn(app, acme.slug, alice.email);
    const out = await on(app, acme.slug, cookie).post('/api/auth/sign-out');
    expect(out.status).toBe(204);
    expect((await on(app, acme.slug, cookie).get('/api/auth/me')).status).toBe(401);
  });

  it('expires idle sessions', async () => {
    const { acme, alice } = await setup();
    const cookie = await signIn(app, acme.slug, alice.email);
    await prisma.session.updateMany({
      where: { userId: alice.id },
      data: { lastSeenAt: new Date(Date.now() - 8 * 86_400_000) },
    });
    expect((await on(app, acme.slug, cookie).get('/api/auth/me')).status).toBe(401);
  });
});

describe('password reset', () => {
  it('answers the same for known and unknown emails and emails only real users', async () => {
    const { acme, alice } = await setup();
    const known = await on(app, acme.slug)
      .post('/api/auth/forgot-password')
      .send({ email: alice.email });
    const unknown = await on(app, acme.slug)
      .post('/api/auth/forgot-password')
      .send({ email: 'nobody@acme.example' });
    await tasks.drain();
    expect(known.status).toBe(202);
    expect(unknown.body).toEqual(known.body);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]!.to).toEqual([alice.email]);
    expect(mailer.sent[0]!.text).toContain(`https://${acme.slug}.portal.test/set-password#token=`);
  });

  it('does not email a user of another account', async () => {
    const { globex, alice } = await setup();
    await on(app, globex.slug).post('/api/auth/forgot-password').send({ email: alice.email });
    await tasks.drain();
    expect(mailer.sent).toHaveLength(0);
  });

  it('sets a new password once; the link is then refused', async () => {
    const { acme, alice } = await setup();
    const before = await signIn(app, acme.slug, alice.email);
    await on(app, acme.slug).post('/api/auth/forgot-password').send({ email: alice.email });
    await tasks.drain();
    const token = linkToken(mailer.sent[0]!.text);

    const check = await on(app, acme.slug).post('/api/auth/password-link').send({ token });
    expect(check.status).toBe(200);
    expect(check.body).toEqual({ purpose: 'RESET', email: alice.email });

    const set = await on(app, acme.slug)
      .post('/api/auth/set-password')
      .send({ token, password: 'a brand new passphrase' });
    expect(set.status).toBe(200);
    // Signed in by the reset, and signed out everywhere else.
    expect((await on(app, acme.slug, sessionCookie(set)).get('/api/auth/me')).status).toBe(200);
    expect((await on(app, acme.slug, before).get('/api/auth/me')).status).toBe(401);

    const again = await on(app, acme.slug)
      .post('/api/auth/set-password')
      .send({ token, password: 'another new passphrase' });
    expect(again.status).toBe(410);

    await signIn(app, acme.slug, alice.email, 'a brand new passphrase');
  });

  it('refuses an expired link', async () => {
    const { acme, alice } = await setup();
    await on(app, acme.slug).post('/api/auth/forgot-password').send({ email: alice.email });
    await tasks.drain();
    const token = linkToken(mailer.sent[0]!.text);
    await prisma.passwordToken.updateMany({
      where: { userId: alice.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const res = await on(app, acme.slug)
      .post('/api/auth/set-password')
      .send({ token, password: 'a brand new passphrase' });
    expect(res.status).toBe(410);
  });

  it('refuses a link used at another account’s subdomain', async () => {
    const { acme, globex, alice } = await setup();
    await on(app, acme.slug).post('/api/auth/forgot-password').send({ email: alice.email });
    await tasks.drain();
    const token = linkToken(mailer.sent[0]!.text);
    const res = await on(app, globex.slug)
      .post('/api/auth/set-password')
      .send({ token, password: 'a brand new passphrase' });
    expect(res.status).toBe(410);
  });

  it('enforces a minimum password length', async () => {
    const { acme, alice } = await setup();
    await on(app, acme.slug).post('/api/auth/forgot-password').send({ email: alice.email });
    await tasks.drain();
    const token = linkToken(mailer.sent[0]!.text);
    const res = await on(app, acme.slug)
      .post('/api/auth/set-password')
      .send({ token, password: 'short' });
    expect(res.status).toBe(400);
  });
});

describe('throttling', () => {
  it('limits repeated sign-in attempts', async () => {
    const throttled = buildTestApp({ RATE_LIMIT_ENABLED: 'true' });
    const { acme, alice } = await setup();
    let last = 0;
    for (let i = 0; i < 21; i++) {
      const res = await on(throttled.app, acme.slug)
        .post('/api/auth/sign-in')
        .send({ email: alice.email, password: 'wrong password' });
      last = res.status;
    }
    expect(last).toBe(429);
  });
});
