import { describe, expect, it } from 'vitest';
import { checkLegacyRedirect } from './redirect-check';

const respond = (status: number, location?: string) =>
  new Response(null, { status, headers: location ? { location } : {} });

describe('checkLegacyRedirect', () => {
  it('passes when every path redirects permanently to the same path on the portal', async () => {
    const seen: string[] = [];
    const fake = (async (url: string, init?: RequestInit) => {
      seen.push(`${url} ${init?.redirect}`);
      return respond(301, url.replace('https://tracking.old.example', 'https://first.portal.test'));
    }) as unknown as typeof fetch;
    const results = await checkLegacyRedirect(
      'https://tracking.old.example/anything',
      'https://first.portal.test',
      ['/', '/shipments/48213?tab=documents'],
      fake,
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(seen).toEqual([
      'https://tracking.old.example/ manual',
      'https://tracking.old.example/shipments/48213?tab=documents manual',
    ]);
  });

  it('fails on a temporary redirect, a dropped path or an error', async () => {
    const answers = [
      respond(302, 'https://first.portal.test/'),
      respond(301, 'https://first.portal.test/'),
    ];
    let i = 0;
    const fake = (async () => {
      if (i === 2) throw new Error('connection refused');
      return answers[i++]!;
    }) as unknown as typeof fetch;
    const results = await checkLegacyRedirect(
      'https://tracking.old.example',
      'https://first.portal.test',
      ['/', '/shipments/1', '/x'],
      fake,
    );
    expect(results.map((r) => r.ok)).toEqual([false, false, false]);
    expect(results[0]!.detail).toContain('got 302');
    expect(results[1]!.detail).toContain('expected 301 to https://first.portal.test/shipments/1');
    expect(results[2]!.detail).toContain('connection refused');
  });
});
