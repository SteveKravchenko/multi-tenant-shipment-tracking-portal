import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';

const base = {
  DATABASE_URL: 'postgresql://x',
  PORTAL_BASE_DOMAIN: 'OurPortalDomain.com',
  TMS_BASE_URL: 'https://tms.example.com',
  TMS_API_KEY: 'key',
  GOOGLE_CLIENT_ID: 'client.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'secret',
  STAFF_GOOGLE_DOMAIN: 'Brokerage.com',
  MAIL_FROM: 'tracking@mail.ourportaldomain.com',
};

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

  it('requires TMS settings and a shared call budget within 60/minute in production', () => {
    const { TMS_API_KEY: _k, ...noKey } = base;
    expect(() => loadConfig({ ...noKey, NODE_ENV: 'production' })).toThrow(/TMS_API_KEY/);
    expect(() =>
      loadConfig({
        ...base,
        NODE_ENV: 'production',
        TMS_SYNC_CALLS_PER_MINUTE: '50',
        TMS_WEB_CALLS_PER_MINUTE: '20',
      }),
    ).toThrow(/must not exceed 60/);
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

  it('requires Google sign-in settings in production and never allows dev sign-in there', () => {
    const { GOOGLE_CLIENT_SECRET: _s, ...noSecret } = base;
    expect(() => loadConfig({ ...noSecret, NODE_ENV: 'production' })).toThrow(/GOOGLE_CLIENT_ID/);
    expect(() =>
      loadConfig({ ...base, NODE_ENV: 'production', STAFF_DEV_SIGN_IN: 'true' }),
    ).toThrow(/STAFF_DEV_SIGN_IN/);
    const c = loadConfig({ ...base, NODE_ENV: 'production' });
    expect(c.staff.domain).toBe('brokerage.com');
    expect(c.staff.devSignIn).toBe(false);
  });

  it('sends email through SES in production, with a From address', () => {
    const prod = loadConfig({ ...base, NODE_ENV: 'production' });
    expect(prod.mail).toEqual({ driver: 'ses', from: 'tracking@mail.ourportaldomain.com' });
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', MAIL_FROM: undefined })).toThrow(
      /MAIL_FROM/,
    );
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', MAIL_DRIVER: 'log' })).toThrow(
      /MAIL_DRIVER/,
    );
    expect(loadConfig({ ...base, MAIL_FROM: undefined }).mail.driver).toBe('log');
    expect(loadConfig({ ...base, ALERT_LOOKBACK_HOURS: '6' }).alerts.lookbackMs).toBe(6 * 3600_000);
  });
});
