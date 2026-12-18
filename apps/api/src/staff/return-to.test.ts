import { describe, expect, it } from 'vitest';
import { safeReturnTo } from './auth-routes';

describe('safeReturnTo', () => {
  it('keeps paths on the admin site', () => {
    expect(safeReturnTo('/accounts/1?tab=users')).toBe('/accounts/1?tab=users');
  });

  it('refuses anything that could leave the site', () => {
    for (const v of [
      '//evil.example',
      'https://evil.example',
      '/\\evil.example',
      '/a\nb',
      '/a\u0000',
      undefined,
      42,
    ]) {
      expect(safeReturnTo(v)).toBe('/');
    }
  });
});
