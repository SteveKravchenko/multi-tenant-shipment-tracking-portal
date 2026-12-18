import { describe, expect, it } from 'vitest';
import { dateTime, safeNext } from './format';

describe('format', () => {
  it('shows times in the account time zone', () => {
    expect(dateTime('2026-03-05T19:07:00Z', 'America/Chicago')).toBe('Mar 5, 2026, 1:07 PM CST');
    expect(dateTime(null, 'America/Chicago')).toBe('—');
  });

  it('only redirects within the portal after sign-in', () => {
    expect(safeNext('/shipments/abc')).toBe('/shipments/abc');
    expect(safeNext('//evil.example')).toBe('/');
    expect(safeNext('https://evil.example')).toBe('/');
    expect(safeNext(null)).toBe('/');
  });
});
