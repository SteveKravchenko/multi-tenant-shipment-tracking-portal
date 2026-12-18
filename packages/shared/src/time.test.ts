import { describe, expect, it } from 'vitest';
import { formatDateTime, formatDateTimeForCsv, isValidTimeZone } from './time';

describe('time zones', () => {
  const instant = '2026-03-05T19:07:00Z';

  it('validates IANA zones', () => {
    expect(isValidTimeZone('America/Chicago')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
  });

  it('formats the same instant in each account time zone', () => {
    expect(formatDateTime(instant, 'America/New_York')).toBe('Mar 5, 2026, 2:07 PM EST');
    expect(formatDateTime(instant, 'America/Chicago')).toBe('Mar 5, 2026, 1:07 PM CST');
    expect(formatDateTime(instant, 'America/Los_Angeles')).toBe('Mar 5, 2026, 11:07 AM PST');
  });

  it('handles daylight saving time', () => {
    expect(formatDateTime('2026-07-01T16:00:00Z', 'America/New_York')).toBe(
      'Jul 1, 2026, 12:00 PM EDT',
    );
  });

  it('formats CSV timestamps in 24h local time', () => {
    expect(formatDateTimeForCsv(instant, 'America/Chicago')).toBe('2026-03-05 13:07 CST');
  });
});
