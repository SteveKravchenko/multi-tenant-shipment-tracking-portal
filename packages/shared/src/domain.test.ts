import { describe, expect, it } from 'vitest';
import { isValidEmail, isValidTmsCode, normalizeEmail, normalizeTmsCode } from './domain';

describe('domain helpers', () => {
  it('normalizes TMS codes', () => {
    expect(normalizeTmsCode('  acme01 ')).toBe('ACME01');
    expect(isValidTmsCode('acme-plant_2')).toBe(true);
    expect(isValidTmsCode('')).toBe(false);
    expect(isValidTmsCode('ACME 01')).toBe(false);
  });

  it('normalizes and validates emails', () => {
    expect(normalizeEmail(' Jane.Doe@Example.COM ')).toBe('jane.doe@example.com');
    expect(isValidEmail('dock@receiving.example.com')).toBe(true);
    expect(isValidEmail('not-an-email')).toBe(false);
  });
});
