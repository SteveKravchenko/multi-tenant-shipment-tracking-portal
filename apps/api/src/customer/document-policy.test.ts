import { describe, expect, it } from 'vitest';
import { customerMaySee } from './document-policy';

describe('customerMaySee', () => {
  it('never shows rate confirmations, on any account', () => {
    for (const invoicesEnabled of [true, false]) {
      expect(customerMaySee('RATE_CONFIRMATION', { invoicesEnabled })).toBe(false);
      expect(customerMaySee('rate_confirmation', { invoicesEnabled })).toBe(false);
    }
  });

  it('shows BOL and POD', () => {
    expect(customerMaySee('BOL', { invoicesEnabled: false })).toBe(true);
    expect(customerMaySee('POD', { invoicesEnabled: false })).toBe(true);
  });

  it('shows invoices only when the account allows them', () => {
    expect(customerMaySee('INVOICE', { invoicesEnabled: true })).toBe(true);
    expect(customerMaySee('INVOICE', { invoicesEnabled: false })).toBe(false);
  });

  it('denies unknown types', () => {
    expect(customerMaySee('CARRIER_SETTLEMENT', { invoicesEnabled: true })).toBe(false);
    expect(customerMaySee('OTHER', { invoicesEnabled: true })).toBe(false);
    expect(customerMaySee('', { invoicesEnabled: true })).toBe(false);
  });
});
