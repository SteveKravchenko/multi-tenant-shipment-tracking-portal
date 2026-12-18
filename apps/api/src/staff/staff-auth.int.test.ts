import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../db/prisma';
import { ADMIN_HOST, ADMIN_ORIGIN, buildTestApp, STAFF_DOMAIN } from '../../test/app';
import { createAccount, createUser, uniq } from '../../test/factories';
import { admin, passwordHash, signIn, staffCookie, staffSignIn } from '../../test/http';
import { StaffSignInError } from './google';

afterAll(() => prisma.$disconnect());

const { app, google } = buildTestApp();

const cookiesOf = (res: request.Response) =>
  (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
const bindingCookie = (res: request.Response) =>
  cookiesOf(res)
    .find((c) => c.startsWith('__Host-portal_staff_oauth='))!
    .split(';')[0]!;

/** Starts Google sign-in like the browser does; returns the binding cookie. */
async function start(next = '/accounts') {
  const res = await admin(app).get(`/api/auth/google/start?next=${encodeURIComponent(next)}`);
  expect(res.status).toBe(303);
  expect(res.headers.location).toMatch(/^https:\/\/accounts\.google\.test\/auth\?state=/);
  return bindingCookie(res);
}

const callback = (query: Record<string, string>, cookie?: string) => {
  const t = request(app)
    .get(`/api/auth/google/callback?${new URLSearchParams(query)}`)
    .set('Host', ADMIN_HOST);
  return cookie ? t.set('Cookie', cookie) : t;
};

const staff = (local: string) => ({
  sub: uniq('sub'),
  email: `${local}@${STAFF_DOMAIN}`,
  name: 'Pat Ops',
});

describe('staff Google sign-in', () => {
  it('signs a company Workspace user in and returns to the page they asked for', async () => {
    const binding = await start('/accounts/123?tab=users');
    const req = google.requests.at(-1)!;
    expect(req.redirectUri).toBe(`${ADMIN_ORIGIN}/api/auth/google/callback`);
    expect(req.codeChallenge).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const who = staff(uniq('pat'));
    const { code, state } = google.approve(who);
    const res = await callback({ code, state }, binding);
    expect(res.status).toBe(303);
    expect(res.headers.location).toBe('/accounts/123?tab=users');
    const cookie = staffCookie(res);
    expect(cookiesOf(res).find((c) => c.startsWith('__Host-portal_staff='))).toMatch(
      /HttpOnly.*Secure|Secure.*HttpOnly/,
    );
    expect(cookiesOf(res).join('\n')).not.toMatch(/Domain=/i);

    const me = await admin(app, cookie).get('/api/me');
    expect(me.status).toBe(200);
    expect(me.body.email).toBe(who.email);
  });

  it('refuses a callback without the browser that started it (login CSRF)', async () => {
    await start();
    const { code, state } = google.approve(staff(uniq('x')));
    const res = await callback({ code, state }); // no binding cookie
    expect(res.headers.location).toBe('/sign-in?error=expired');

    const otherBrowser = await start();
    const { code: c2 } = google.approve(staff(uniq('y')));
    const res2 = await callback({ code: c2, state }, otherBrowser); // someone else's state
    expect(res2.headers.location).toBe('/sign-in?error=expired');
    expect(cookiesOf(res2).some((c) => c.startsWith('__Host-portal_staff='))).toBe(false);
  });

  it('uses each state once', async () => {
    const binding = await start();
    const { code, state } = google.approve(staff(uniq('once')));
    expect((await callback({ code, state }, binding)).headers.location).toBe('/accounts');
    const again = await callback({ code, state }, binding);
    expect(again.headers.location).toBe('/sign-in?error=expired');
  });

  it('refuses an expired state', async () => {
    const binding = await start();
    const { code, state } = google.approve(staff(uniq('late')));
    await prisma.staffOauthState.updateMany({
      where: { expiresAt: { gt: new Date() } },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await callback({ code, state }, binding)).headers.location).toBe(
      '/sign-in?error=expired',
    );
  });

  it('refuses accounts outside the company Workspace', async () => {
    let binding = await start();
    let approved = google.approve(new StaffSignInError('not_allowed', 'not a Workspace account'));
    expect((await callback(approved, binding)).headers.location).toBe('/sign-in?error=not_allowed');

    // Even if Google returned another domain's identity, the app checks the domain itself.
    binding = await start();
    approved = google.approve({ sub: uniq('s'), email: 'pat@gmail.com', name: null });
    expect((await callback(approved, binding)).headers.location).toBe('/sign-in?error=not_allowed');
    expect(await prisma.staffUser.count({ where: { email: 'pat@gmail.com' } })).toBe(0);
  });

  it('refuses an email that now belongs to a different Google account', async () => {
    const email = `${uniq('reused')}@${STAFF_DOMAIN}`;
    let binding = await start();
    await callback(google.approve({ sub: 'first-person', email, name: null }), binding);
    binding = await start();
    const res = await callback(
      google.approve({ sub: 'second-person', email, name: null }),
      binding,
    );
    expect(res.headers.location).toBe('/sign-in?error=not_allowed');
  });

  it('reports a cancelled sign-in', async () => {
    const binding = await start();
    const res = await callback({ error: 'access_denied', state: 'x' }, binding);
    expect(res.headers.location).toBe('/sign-in?error=cancelled');
  });

  it('only returns to paths on the admin site', async () => {
    for (const next of ['//evil.example/x', 'https://evil.example', '/\\evil.example']) {
      const binding = await start(next);
      const res = await callback(google.approve(staff(uniq('r'))), binding);
      expect(res.headers.location).toBe('/');
    }
  });
});

describe('staff sessions', () => {
  it('requires a staff session for staff endpoints', async () => {
    expect((await admin(app).get('/api/me')).status).toBe(401);
    expect(
      (await admin(app, '__Host-portal_staff=forged-token-value-1234567890').get('/api/me')).status,
    ).toBe(401);
  });

  it('ignores a customer session presented to the admin site', async () => {
    const account = await createAccount();
    const user = await createUser(account.id, { passwordHash: await passwordHash() });
    const customerCookie = await signIn(app, account.slug, user.email);
    expect((await admin(app, customerCookie).get('/api/me')).status).toBe(401);
    // Even with the value moved into the staff cookie's name.
    const value = customerCookie.split('=')[1];
    expect((await admin(app, `__Host-portal_staff=${value}`).get('/api/me')).status).toBe(401);
  });

  it('signs out', async () => {
    const cookie = await staffSignIn(app, uniq('out'));
    expect((await admin(app, cookie).post('/api/auth/sign-out')).status).toBe(204);
    expect((await admin(app, cookie).get('/api/me')).status).toBe(401);
  });

  it('expires idle sessions', async () => {
    const cookie = await staffSignIn(app, uniq('idle'));
    await prisma.staffSession.updateMany({
      where: { staffUser: { email: { startsWith: 'idle' } } },
      data: { lastSeenAt: new Date(Date.now() - 3 * 3600 * 1000) },
    });
    expect((await admin(app, cookie).get('/api/me')).status).toBe(401);
  });
});

describe('dev sign-in', () => {
  it('only accepts company addresses', async () => {
    const res = await admin(app).post('/api/auth/dev-sign-in').send({ email: 'pat@gmail.com' });
    expect(res.status).toBe(400);
  });

  it('does not exist unless enabled', async () => {
    const off = buildTestApp({ STAFF_DEV_SIGN_IN: 'false' });
    const res = await admin(off.app)
      .post('/api/auth/dev-sign-in')
      .send({ email: `a@${STAFF_DOMAIN}` });
    expect(res.status).toBe(404);
    const options = await admin(off.app).get('/api/auth/options');
    expect(options.body).toEqual({
      google: true,
      devSignIn: false,
      domain: STAFF_DOMAIN,
      companyName: 'Buckeye Freight',
    });
  });
});
