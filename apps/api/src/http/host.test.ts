import { describe, expect, it } from 'vitest';
import { classifyHost, normalizeHost } from './host';

const BASE = 'ourportaldomain.com';

describe('normalizeHost', () => {
  it('lower-cases and strips port and trailing dot', () => {
    expect(normalizeHost('ACME.OurPortalDomain.com:443')).toBe('acme.ourportaldomain.com');
    expect(normalizeHost('acme.ourportaldomain.com.')).toBe('acme.ourportaldomain.com');
    expect(normalizeHost(undefined)).toBe('');
  });
});

describe('classifyHost', () => {
  it('routes the admin host to the dashboard', () => {
    expect(classifyHost('admin.ourportaldomain.com', BASE)).toEqual({ kind: 'admin' });
    expect(classifyHost('ADMIN.ourportaldomain.com:8080', BASE)).toEqual({ kind: 'admin' });
  });

  it('routes a single-label subdomain to a portal', () => {
    expect(classifyHost('acme.ourportaldomain.com', BASE)).toEqual({
      kind: 'tenant',
      slug: 'acme',
    });
    expect(classifyHost('acme-foods.ourportaldomain.com', BASE)).toEqual({
      kind: 'tenant',
      slug: 'acme-foods',
    });
  });

  it('never treats reserved or malformed names as portals', () => {
    for (const host of [
      'www.ourportaldomain.com',
      'api.ourportaldomain.com',
      'mail.ourportaldomain.com',
      'status.ourportaldomain.com',
      'app.ourportaldomain.com',
      'ab.ourportaldomain.com',
      'a.b.ourportaldomain.com',
      'ourportaldomain.com',
      'acme.ourportaldomain.com.evil.com',
      'evil.com',
      '',
    ]) {
      expect(classifyHost(host, BASE).kind, host).toBe('unknown');
    }
  });

  it('does not match a look-alike domain', () => {
    expect(classifyHost('acme.notourportaldomain.com', BASE).kind).toBe('unknown');
    expect(classifyHost('acmeourportaldomain.com', BASE).kind).toBe('unknown');
  });

  it('recognises the legacy single-customer address', () => {
    expect(classifyHost('tracking.oldbroker.com', BASE, ['tracking.oldbroker.com'])).toEqual({
      kind: 'legacy',
    });
  });
});
