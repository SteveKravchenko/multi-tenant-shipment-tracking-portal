/**
 * Tenant isolation suite: the proof behind acceptance items 3, 4 and 5.
 *
 *   3. A user of one account cannot reach the other account's shipments, documents, search
 *      results or exports by link, API call or guessed id.
 *   4. A user of one account cannot sign in at the other account's subdomain.
 *   5. No customer user can download a rate confirmation. Invoices appear only where the
 *      account's setting allows them.
 *
 * Runs on every push (CI "Integration tests" job). The route inventory test at the bottom
 * fails when a customer endpoint is added without being listed here, so new endpoints cannot
 * ship without isolation coverage.
 */
import { type Account, type Shipment, type User } from '../src/generated/prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminApp } from '../src/admin/router';
import { customerApp } from '../src/customer/router';
import { prisma } from '../src/db/prisma';
import { withTenant } from '../src/db/tenant';
import { buildTestApp, hostFor, originFor } from './app';
import { createAccount, createShipment, createUser, uniq } from './factories';
import { admin, on, PASSWORD, passwordHash, signIn, staffSignIn } from './http';
import { listRoutes } from './routes';

afterAll(() => prisma.$disconnect());

const { app, tms, deps } = buildTestApp();

interface Side {
  account: Account;
  user: User;
  cookie: string;
  shipments: Shipment[];
  marker: string;
}

let A: Side;
let B: Side;

async function makeSide(invoicesEnabled: boolean, sharedEmail: string, password: string) {
  const marker = uniq('M').toUpperCase();
  const account = await createAccount({ invoicesEnabled });
  const user = await createUser(account.id, {
    email: sharedEmail,
    passwordHash: await (password === PASSWORD
      ? passwordHash()
      : import('../src/auth/passwords').then((m) => m.hashPassword(password))),
  });
  const shipments: Shipment[] = [];
  for (let i = 0; i < 3; i++) {
    const s = await createShipment(account.id, {
      loadNumber: `${marker}-L${i}`,
      poNumber: `${marker}-PO${i}`,
      bolNumber: `${marker}-BOL${i}`,
      customerReference: `${marker}-REF${i}`,
      status: 'DELIVERED',
    });
    tms.documents.set(s.tmsLoadId, [
      { id: `${s.id}-bol`, type: 'BOL', fileName: 'bol.pdf', contentType: 'application/pdf' },
      { id: `${s.id}-pod`, type: 'POD', fileName: 'pod.pdf', contentType: 'application/pdf' },
      { id: `${s.id}-inv`, type: 'INVOICE', fileName: 'inv.pdf', contentType: 'application/pdf' },
      {
        id: `${s.id}-rc`,
        type: 'RATE_CONFIRMATION',
        fileName: 'rate-con.pdf',
        contentType: 'application/pdf',
      },
    ]);
    shipments.push(s);
  }
  const cookie = await signIn(app, account.slug, user.email, password);
  return { account, user, cookie, shipments, marker };
}

beforeAll(async () => {
  // The same person can exist in both accounts (e.g. a 3PL coordinator) with different
  // passwords; they are two separate users.
  const email = `${uniq('shared')}@logistics.example`;
  A = await makeSide(true, email, PASSWORD);
  B = await makeSide(false, email, 'globex only password');
});

const asA = () => on(app, A.account.slug, A.cookie);
const ids = (body: { items: Array<{ id: string }> }) => body.items.map((i) => i.id);

describe('3. no cross-account access to shipments, search, export or documents', () => {
  it('lists only the signed-in account’s shipments', async () => {
    const res = await asA().get('/api/shipments?pageSize=100');
    expect(res.status).toBe(200);
    expect(ids(res.body).sort()).toEqual(A.shipments.map((s) => s.id).sort());
    expect(res.body.total).toBe(A.shipments.length);
  });

  it('finds nothing when searching for the other account’s numbers', async () => {
    for (const q of [
      B.marker,
      B.shipments[0]!.loadNumber,
      B.shipments[0]!.poNumber!,
      B.shipments[0]!.bolNumber!,
    ]) {
      const res = await asA().get(`/api/shipments?q=${encodeURIComponent(q)}`);
      expect(res.status).toBe(200);
      expect(res.body.total, q).toBe(0);
    }
  });

  it('exports only the signed-in account’s shipments, whatever the filters', async () => {
    for (const query of ['', `?q=${B.marker}`, '?status=delivered', '?pageSize=100&page=1']) {
      const res = await asA().get(`/api/shipments/export.csv${query}`);
      expect(res.status).toBe(200);
      expect(res.text, query).not.toContain(B.marker);
    }
    const all = await asA().get('/api/shipments/export.csv');
    for (const s of A.shipments) expect(all.text).toContain(s.loadNumber);
  });

  it('answers 404 for the other account’s shipment, exactly like a shipment that does not exist', async () => {
    const theirs = await asA().get(`/api/shipments/${B.shipments[0]!.id}`);
    const missing = await asA().get('/api/shipments/00000000-0000-4000-8000-000000000000');
    expect(theirs.status).toBe(404);
    expect(theirs.body).toEqual(missing.body);
  });

  it('never asks the TMS about the other account’s loads', async () => {
    const before = tms.calls;
    const target = B.shipments[1]!;
    const list = await asA().get(`/api/shipments/${target.id}/documents`);
    const pod = await asA().get(`/api/shipments/${target.id}/documents/${target.id}-pod`);
    const bol = await asA().get(`/api/shipments/${target.id}/documents/${target.id}-bol`);
    expect([list.status, pod.status, bol.status]).toEqual([404, 404, 404]);
    expect(tms.calls).toBe(before);
  });

  it('cannot fetch another load’s document through its own shipment', async () => {
    const mine = A.shipments[0]!;
    const theirs = B.shipments[0]!;
    const res = await asA().get(`/api/shipments/${mine.id}/documents/${theirs.id}-pod`);
    expect(res.status).toBe(404);
  });

  it('rejects guessed and malformed ids without errors', async () => {
    for (const id of ['1', '../shipments', "' OR 1=1 --", B.shipments[0]!.tmsLoadId]) {
      const res = await asA().get(`/api/shipments/${encodeURIComponent(id)}`);
      expect(res.status, id).toBe(404);
    }
  });

  it('keeps the database layer closed even if a query forgets its account filter', async () => {
    const leaked = await withTenant(A.account.id, (tx) =>
      tx.shipment.findMany({ where: { id: { in: B.shipments.map((s) => s.id) } } }),
    );
    expect(leaked).toEqual([]);
  });
});

describe('4. no sign-in or session at another account’s subdomain', () => {
  it('refuses A’s user at B’s subdomain with the usual message, even with A’s correct password', async () => {
    const res = await on(app, B.account.slug)
      .post('/api/auth/sign-in')
      .send({ email: A.user.email, password: PASSWORD });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'invalid_credentials', message: 'Wrong email or password.' });
  });

  it('treats the same email in two accounts as two separate users', async () => {
    // B's password does not work at A and vice versa.
    const atA = await on(app, A.account.slug)
      .post('/api/auth/sign-in')
      .send({ email: B.user.email, password: 'globex only password' });
    expect(atA.status).toBe(401);
    const me = await on(app, B.account.slug, B.cookie).get('/api/auth/me');
    expect(me.body.user.id).toBe(B.user.id);
    expect(me.body.account.slug).toBe(B.account.slug);
  });

  it('ignores A’s session cookie on every B endpoint', async () => {
    const atB = on(app, B.account.slug, A.cookie);
    expect((await atB.get('/api/auth/me')).status).toBe(401);
    expect((await atB.get('/api/shipments')).status).toBe(401);
    expect((await atB.get('/api/shipments/export.csv')).status).toBe(401);
    expect((await atB.get(`/api/shipments/${B.shipments[0]!.id}`)).status).toBe(401);
  });

  it('sets session cookies for the exact subdomain only', async () => {
    const res = await on(app, A.account.slug)
      .post('/api/auth/sign-in')
      .send({ email: A.user.email, password: PASSWORD });
    const cookie = (res.headers['set-cookie'] as unknown as string[])[0]!;
    expect(cookie.startsWith('__Host-')).toBe(true);
    expect(cookie).not.toMatch(/domain=/i);
  });

  it('refuses requests sent from another portal’s pages', async () => {
    const res = await on(app, A.account.slug, A.cookie)
      .post('/api/auth/sign-out')
      .set('Origin', originFor(B.account.slug));
    expect(res.status).toBe(403);
    expect((await asA().get('/api/auth/me')).status).toBe(200);
  });
});

describe('5. rate confirmations never, invoices only where allowed', () => {
  it('never lists or serves a rate confirmation, on any account', async () => {
    for (const side of [A, B]) {
      const api = on(app, side.account.slug, side.cookie);
      for (const s of side.shipments) {
        const list = await api.get(`/api/shipments/${s.id}/documents`);
        expect(list.body.items.map((d: { type: string }) => d.type)).not.toContain(
          'RATE_CONFIRMATION',
        );
        expect((await api.get(`/api/shipments/${s.id}/documents/${s.id}-rc`)).status).toBe(404);
      }
    }
  });

  it('shows and serves invoices where the setting allows them', async () => {
    const s = A.shipments[0]!;
    const list = await asA().get(`/api/shipments/${s.id}/documents`);
    expect(list.body.items.map((d: { type: string }) => d.type)).toContain('INVOICE');
    expect((await asA().get(`/api/shipments/${s.id}/documents/${s.id}-inv`)).status).toBe(200);
  });

  it('hides invoices where the setting is off', async () => {
    const api = on(app, B.account.slug, B.cookie);
    const s = B.shipments[0]!;
    const list = await api.get(`/api/shipments/${s.id}/documents`);
    expect(list.body.items.map((d: { type: string }) => d.type)).toEqual(['BOL', 'POD']);
    expect((await api.get(`/api/shipments/${s.id}/documents/${s.id}-inv`)).status).toBe(404);
  });
});

/**
 * Every customer endpoint, classified. Public endpoints work before sign-in by design (the
 * branded sign-in page and the auth flows). Every other endpoint must refuse a request with
 * no session and a request carrying another account's session.
 */
const PUBLIC_ROUTES = [
  'GET /api/branding',
  'GET /api/branding/logo',
  'POST /api/auth/forgot-password',
  'POST /api/auth/password-link',
  'POST /api/auth/set-password',
  'POST /api/auth/sign-in',
  'POST /api/auth/sign-out',
];

function concrete(route: string, shipment: Shipment): [string, string] {
  const [method, path] = route.split(' ') as [string, string];
  return [
    method,
    path
      .replace(':id', shipment.id)
      .replace(':documentId', `${shipment.id}-pod`)
      .replace(':userId', '00000000-0000-4000-8000-000000000000')
      .replace(':event', 'DELIVERED'),
  ];
}

describe('route inventory', () => {
  const routes = listRoutes(customerApp(deps));

  it('knows every customer route (add new routes to this suite)', () => {
    expect(routes.length).toBeGreaterThan(PUBLIC_ROUTES.length);
    for (const r of PUBLIC_ROUTES) expect(routes).toContain(r);
  });

  it('refuses every non-public route without a session or with another account’s session', async () => {
    const protectedRoutes = routes.filter((r) => !PUBLIC_ROUTES.includes(r));
    expect(protectedRoutes.length).toBeGreaterThan(0);
    for (const route of protectedRoutes) {
      const [method, path] = concrete(route, B.shipments[0]!);
      const call = (cookie?: string) => {
        const api = on(app, B.account.slug, cookie);
        const m = method.toLowerCase() as 'get' | 'post' | 'patch' | 'put' | 'delete';
        return api[m](path).send({});
      };
      const anonymous = await call();
      const otherAccount = await call(A.cookie);
      expect(anonymous.status, `${route} without a session`).toBe(401);
      expect(otherAccount.status, `${route} with another account's session`).toBe(401);
    }
  });

  it('lets an admin see and change only their own account’s users, on every :userId route', async () => {
    const aAdmin = await createUser(A.account.id, {
      role: 'CUSTOMER_ADMIN',
      passwordHash: await passwordHash(),
    });
    const bAdmin = await createUser(B.account.id, {
      role: 'CUSTOMER_ADMIN',
      passwordHash: await passwordHash(),
    });
    const api = on(app, A.account.slug, await signIn(app, A.account.slug, aAdmin.email));
    const team = await api.get('/api/team');
    expect(team.status).toBe(200);
    const teamIds = ids(team.body);
    expect(teamIds).toContain(aAdmin.id);
    expect(teamIds).not.toContain(B.user.id);
    expect(teamIds).not.toContain(bAdmin.id);

    const userRoutes = routes.filter((r) => r.includes(':userId'));
    expect(userRoutes.length).toBeGreaterThanOrEqual(4);
    for (const route of userRoutes) {
      const [method, path] = route.split(' ') as [string, string];
      const m = method.toLowerCase() as 'get' | 'post' | 'patch' | 'put' | 'delete';
      for (const target of [B.user, bAdmin]) {
        const res = await api[m](path.replace(':userId', target.id)).send({
          role: 'CUSTOMER_USER',
          name: 'changed',
        });
        expect(res.status, route).toBe(404);
      }
    }
    const after = await prisma.user.findMany({ where: { id: { in: [B.user.id, bAdmin.id] } } });
    for (const u of after) {
      expect(u.status).toBe('ACTIVE');
      expect(u.name).toBeNull();
    }
    expect(after.find((u) => u.id === bAdmin.id)!.role).toBe('CUSTOMER_ADMIN');
  });

  it('answers 404 on every :id route when the id belongs to another account', async () => {
    const idRoutes = routes.filter((r) => r.includes(':id') && !PUBLIC_ROUTES.includes(r));
    for (const route of idRoutes) {
      const [method, path] = concrete(route, B.shipments[0]!);
      const m = method.toLowerCase() as 'get' | 'post' | 'patch' | 'put' | 'delete';
      const res = await asA()[m](path).send({});
      expect(res.status, route).toBe(404);
    }
  });
});

/** Admin routes reachable without a staff session: only the sign-in flow itself. */
const ADMIN_PUBLIC_ROUTES = [
  'GET /api/auth/google/callback',
  'GET /api/auth/google/start',
  'GET /api/auth/options',
  'POST /api/auth/dev-sign-in',
  'POST /api/auth/sign-out',
];

describe('admin site: staff only, and customers never reach it', () => {
  const routes = listRoutes(adminApp(deps));

  it('knows every admin route (add new routes to this suite)', () => {
    for (const r of ADMIN_PUBLIC_ROUTES) expect(routes).toContain(r);
    expect(routes.filter((r) => !ADMIN_PUBLIC_ROUTES.includes(r)).length).toBeGreaterThan(0);
  });

  it('refuses every other admin route without a staff session, including with a customer session', async () => {
    const protectedRoutes = routes.filter((r) => !ADMIN_PUBLIC_ROUTES.includes(r));
    // A customer session value, presented under both cookie names.
    const customerValue = A.cookie.split('=')[1];
    for (const route of protectedRoutes) {
      const [method, path] = concrete(route, A.shipments[0]!);
      const m = method.toLowerCase() as 'get' | 'post' | 'patch' | 'put' | 'delete';
      for (const cookie of [undefined, A.cookie, `__Host-portal_staff=${customerValue}`]) {
        const res = await admin(app, cookie)[m](path).send({});
        expect(res.status, `${route} with ${cookie ?? 'no cookie'}`).toBe(401);
      }
    }
  });

  it('serves no customer endpoints on the admin host, even to staff', async () => {
    const staff = await staffSignIn(app, uniq('iso'));
    for (const path of [
      '/api/shipments',
      `/api/shipments/${A.shipments[0]!.id}`,
      '/api/branding',
    ]) {
      expect((await admin(app, staff).get(path)).status, path).toBe(404);
    }
  });

  it('ignores a staff session on a customer portal', async () => {
    const staff = await staffSignIn(app, uniq('iso'));
    const value = staff.split('=')[1];
    for (const cookie of [staff, `__Host-portal_session=${value}`]) {
      expect((await on(app, A.account.slug, cookie).get('/api/shipments')).status).toBe(401);
    }
  });
});

describe('unknown and inactive portals', () => {
  it('gives no data from an inactive account’s subdomain, even with a valid old session', async () => {
    const account = await createAccount();
    const user = await createUser(account.id, { passwordHash: await passwordHash() });
    await createShipment(account.id);
    const cookie = await signIn(app, account.slug, user.email);
    await prisma.account.update({ where: { id: account.id }, data: { status: 'INACTIVE' } });
    const res = await on(app, account.slug, cookie).get('/api/shipments');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'not_found', message: 'Portal not found.' });
    expect(hostFor(account.slug)).toContain(account.slug);
  });
});
