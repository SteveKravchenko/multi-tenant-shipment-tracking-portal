import request, { type Response } from 'supertest';
import { type Express } from 'express';
import { hashPassword } from '../src/auth/passwords';
import { ADMIN_HOST, ADMIN_ORIGIN, hostFor, originFor, STAFF_DOMAIN } from './app';

export const PASSWORD = 'correct horse battery';

let cachedHash: Promise<string> | undefined;
/** bcrypt hash of PASSWORD (cost 4 in tests). */
export function passwordHash(): Promise<string> {
  cachedHash ??= hashPassword(PASSWORD);
  return cachedHash;
}

/** "name=value" for the first Set-Cookie header, ready to send back as a Cookie header. */
export function sessionCookie(res: Response): string {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const first = raw?.find((c) => c.includes('portal_session=') && !c.includes('portal_session=;'));
  if (!first) throw new Error(`no session cookie in response (${res.status} ${res.text})`);
  return first.split(';')[0]!;
}

export async function signIn(app: Express, slug: string, email: string, password = PASSWORD) {
  const res = await request(app)
    .post('/api/auth/sign-in')
    .set('Host', hostFor(slug))
    .set('Origin', originFor(slug))
    .send({ email, password });
  if (res.status !== 200) throw new Error(`sign-in failed: ${res.status} ${res.text}`);
  return sessionCookie(res);
}

/** A request on a portal host, as the browser on that portal would send it. */
export function on(app: Express, slug: string, cookie?: string) {
  const host = hostFor(slug);
  const origin = originFor(slug);
  const wrap = (t: request.Test) => {
    t.set('Host', host).set('Origin', origin);
    if (cookie) t.set('Cookie', cookie);
    return t;
  };
  return {
    get: (path: string) => wrap(request(app).get(path)),
    post: (path: string) => wrap(request(app).post(path)),
    patch: (path: string) => wrap(request(app).patch(path)),
    put: (path: string) => wrap(request(app).put(path)),
    delete: (path: string) => wrap(request(app).delete(path)),
  };
}

/** "name=value" of the staff session cookie in a response. */
export function staffCookie(res: Response): string {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const first = raw?.find((c) => c.includes('portal_staff=') && !c.includes('portal_staff=;'));
  if (!first) throw new Error(`no staff session cookie in response (${res.status} ${res.text})`);
  return first.split(';')[0]!;
}

/** Signs a staff member in through the dev sign-in (enabled in tests only). */
export async function staffSignIn(app: Express, local = 'ops') {
  const res = await request(app)
    .post('/api/auth/dev-sign-in')
    .set('Host', ADMIN_HOST)
    .set('Origin', ADMIN_ORIGIN)
    .send({ email: `${local}@${STAFF_DOMAIN}` });
  if (res.status !== 200) throw new Error(`staff sign-in failed: ${res.status} ${res.text}`);
  return staffCookie(res);
}

/** A request on the admin host, as the admin dashboard would send it. */
export function admin(app: Express, cookie?: string) {
  const wrap = (t: request.Test) => {
    t.set('Host', ADMIN_HOST).set('Origin', ADMIN_ORIGIN);
    if (cookie) t.set('Cookie', cookie);
    return t;
  };
  return {
    get: (path: string) => wrap(request(app).get(path)),
    post: (path: string) => wrap(request(app).post(path)),
    patch: (path: string) => wrap(request(app).patch(path)),
    put: (path: string) => wrap(request(app).put(path)),
    delete: (path: string) => wrap(request(app).delete(path)),
  };
}

/** The token from a set-password link in an email body. */
export function linkToken(text: string): string {
  const m = text.match(/#token=([A-Za-z0-9_-]+)/);
  if (!m) throw new Error('no link in email');
  return decodeURIComponent(m[1]!);
}
