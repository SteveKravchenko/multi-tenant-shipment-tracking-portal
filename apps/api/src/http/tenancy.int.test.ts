import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../db/prisma';
import { createAccount, uniq } from '../../test/factories';
import { buildTestApp, hostFor, LEGACY_HOST } from '../../test/app';

afterAll(() => prisma.$disconnect());

describe('host-based routing', () => {
  const { app } = buildTestApp();

  it('serves an active account’s branding on its own subdomain only', async () => {
    const acme = await createAccount({ name: 'Acme Foods', accentColor: '#0f766e' });
    const res = await request(app).get('/api/branding').set('Host', hostFor(acme.slug));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      name: 'Acme Foods',
      slug: acme.slug,
      accentColor: '#0f766e',
      timeZone: 'America/New_York',
      logoUrl: null,
    });
  });

  it('answers an unknown and an inactive slug identically', async () => {
    const inactive = await createAccount({ status: 'INACTIVE' });
    const never = uniq('never-');

    for (const path of ['/', '/shipments/123', '/api/branding']) {
      const a = await request(app).get(path).set('Host', hostFor(inactive.slug));
      const b = await request(app).get(path).set('Host', hostFor(never));
      expect(a.status).toBe(404);
      expect(b.status).toBe(404);
      expect(a.text).toBe(b.text);
      expect(a.headers['content-type']).toBe(b.headers['content-type']);
      expect(a.headers['cache-control']).toBe(b.headers['cache-control']);
      expect(a.text).not.toContain(inactive.slug);
      expect(a.text).not.toContain(inactive.name);
    }
  });

  it('shows the plain "Portal not found" page with the main phone number', async () => {
    const res = await request(app)
      .get('/')
      .set('Host', hostFor(uniq('nope-')));
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('Portal not found');
    expect(res.text).toContain('(614) 555-0100');
  });

  it('never serves a portal on reserved names, nested names or foreign hosts', async () => {
    for (const host of ['www.portal.test', 'api.portal.test', 'x.acme.portal.test', 'evil.com']) {
      const res = await request(app).get('/api/branding').set('Host', host);
      expect(res.status, host).toBe(404);
    }
  });

  it('answers health checks on any host', async () => {
    const res = await request(app).get('/healthz').set('Host', '10.0.1.25');
    expect(res.status).toBe(200);
  });

  it('refuses state-changing requests from another portal’s origin', async () => {
    const acme = await createAccount();
    const globex = await createAccount();
    const res = await request(app)
      .post('/api/anything')
      .set('Host', hostFor(acme.slug))
      .set('Origin', `https://${hostFor(globex.slug)}`)
      .send({});
    expect(res.status).toBe(403);
  });
});

describe('legacy address', () => {
  it('redirects to the first customer’s subdomain and keeps the path and query', async () => {
    const { app } = buildTestApp({
      LEGACY_HOSTS: LEGACY_HOST,
      LEGACY_REDIRECT_SLUG: 'firstcustomer',
      LEGACY_REDIRECT_UNTIL: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const res = await request(app).get('/shipments/3f2c?tab=documents').set('Host', LEGACY_HOST);
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe(
      'https://firstcustomer.portal.test/shipments/3f2c?tab=documents',
    );
  });

  it('stops redirecting after the end date', async () => {
    const { app } = buildTestApp({
      LEGACY_HOSTS: LEGACY_HOST,
      LEGACY_REDIRECT_SLUG: 'firstcustomer',
      LEGACY_REDIRECT_UNTIL: '2020-01-01',
    });
    const res = await request(app).get('/shipments/3f2c').set('Host', LEGACY_HOST);
    expect(res.status).toBe(404);
  });
});
