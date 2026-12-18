import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';

const base = { DATABASE_URL: 'postgresql://x', PORTAL_BASE_DOMAIN: 'OurPortalDomain.com' };

describe('loadConfig', () => {
  it('builds portal and admin origins', () => {
    const c = loadConfig({ ...base, NODE_ENV: 'production' });
    expect(c.baseDomain).toBe('ourportaldomain.com');
    expect(c.portalOrigin('acme')).toBe('https://acme.ourportaldomain.com');
    expect(c.adminOrigin()).toBe('https://admin.ourportaldomain.com');
    expect(c.cookieSecure).toBe(true);
  });

  it('includes a development port in links', () => {
    const c = loadConfig({ ...base, PUBLIC_URL_SCHEME: 'http', PUBLIC_URL_PORT: '5173' });
    expect(c.portalOrigin('acme')).toBe('http://acme.ourportaldomain.com:5173');
    expect(c.cookieSecure).toBe(false);
  });

  it('refuses insecure cookies or http links in production', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', COOKIE_SECURE: 'false' })).toThrow(
      /COOKIE_SECURE/,
    );
    expect(() =>
      loadConfig({ ...base, NODE_ENV: 'production', PUBLIC_URL_SCHEME: 'http' }),
    ).toThrow(/https/);
  });

  it('requires a target slug for legacy hosts', () => {
    expect(() => loadConfig({ ...base, LEGACY_HOSTS: 'tracking.old.com' })).toThrow(
      /LEGACY_REDIRECT_SLUG/,
    );
    const c = loadConfig({
      ...base,
      LEGACY_HOSTS: 'Tracking.Old.com, portal.old.com',
      LEGACY_REDIRECT_SLUG: 'acme',
      LEGACY_REDIRECT_UNTIL: '2027-06-30',
    });
    expect(c.legacy.hosts).toEqual(['tracking.old.com', 'portal.old.com']);
    expect(c.legacy.until?.toISOString()).toBe('2027-06-30T00:00:00.000Z');
  });
});
