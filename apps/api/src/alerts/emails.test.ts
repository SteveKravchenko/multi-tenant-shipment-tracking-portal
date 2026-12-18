import { describe, expect, it } from 'vitest';
import { type AlertShipment, alertEmail } from './emails';

const shipment: AlertShipment = {
  id: '6c1b9a52-8a70-4a51-9f0e-3c1f3d2b8e10',
  loadNumber: '48213',
  poNumber: 'PO-77',
  bolNumber: null,
  customerReference: null,
  originName: 'Acme DC',
  originCity: 'Columbus',
  originState: 'OH',
  destinationName: null,
  destinationCity: 'Chicago',
  destinationState: 'IL',
  deliveryAppointmentStart: new Date('2026-03-06T15:00:00Z'),
  pickedUpAt: new Date('2026-03-05T19:07:00Z'),
  deliveredAt: new Date('2026-03-06T14:30:00Z'),
  eta: new Date('2026-03-06T17:00:00Z'),
  lastLocationCity: 'Fort Wayne',
  lastLocationState: 'IN',
  lastLocationAt: new Date('2026-03-06T12:00:00Z'),
};

const brand = {
  accountName: 'Acme <Foods>',
  accentColor: '#0f766e',
  logoUrl: 'https://acme.portal.test/api/branding/logo?v=1',
  portalUrl: 'https://acme.portal.test',
  companyName: 'Buckeye Freight',
};

const base = {
  shipment,
  brand,
  accountSlug: 'acme',
  timeZone: 'America/Chicago',
  recipient: { email: 'pat@acme.example', isUser: true },
};

describe('alertEmail', () => {
  it('writes a picked up email in the account’s time zone with a tracking link', () => {
    const m = alertEmail({ ...base, event: 'PICKED_UP' });
    expect(m.to).toEqual(['pat@acme.example']);
    expect(m.subject).toBe('Picked up: load 48213, Columbus, OH to Chicago, IL');
    expect(m.fromName).toBe('Acme <Foods> shipment tracking');
    expect(m.tags).toEqual({ type: 'alert', event: 'PICKED_UP', account: 'acme' });
    expect(m.text).toContain('was picked up on Mar 5, 2026, 1:07 PM CST.');
    expect(m.text).toContain('From: Acme DC, Columbus, OH');
    expect(m.text).toContain('PO: PO-77');
    expect(m.text).not.toContain('BOL:');
    expect(m.text).toContain(
      'Track this shipment: https://acme.portal.test/shipments/6c1b9a52-8a70-4a51-9f0e-3c1f3d2b8e10',
    );
    expect(m.html).toContain('Acme &lt;Foods&gt;');
    expect(m.html).not.toContain('Acme <Foods>');
    expect(m.html).toContain('#0f766e');
    expect(m.html).toContain(brand.logoUrl.replace(/&/g, '&amp;'));
    expect(m.text).toContain('you are on the Picked up alert list for Acme <Foods>');
  });

  it('writes a running late email with the appointment, ETA and last location', () => {
    const m = alertEmail({ ...base, event: 'LATE' });
    expect(m.subject).toBe('Running late: load 48213, Columbus, OH to Chicago, IL');
    expect(m.text).toContain('likely to miss its delivery appointment (Mar 6, 2026, 9:00 AM CST)');
    expect(m.text).toContain('The current estimated arrival is Mar 6, 2026, 11:00 AM CST.');
    expect(m.text).toContain('Last location: Fort Wayne, IN (Mar 6, 2026, 6:00 AM CST)');
  });

  it('puts the proof of delivery link first in a delivered email', () => {
    const m = alertEmail({
      ...base,
      event: 'DELIVERED',
      recipient: { email: 'dock@acme.example', isUser: false },
      pod: { url: 'https://acme.portal.test/pod/abc', days: 30 },
    });
    expect(m.subject).toBe('Delivered: load 48213, Columbus, OH to Chicago, IL');
    expect(m.text).toContain('Download proof of delivery: https://acme.portal.test/pod/abc');
    expect(m.text).toContain('The link works for 30 days.');
    expect(m.html).toContain('href="https://acme.portal.test/pod/abc"');
    expect(m.html).toContain(`href="https://acme.portal.test/shipments/${shipment.id}"`);
    expect(m.text).toContain('This address is on the Delivered alert list for Acme <Foods>');
    // Every link stays on the account's own subdomain.
    const hrefs = [...m.html.matchAll(/href="([^"]+)"/g)].map((x) => x[1]);
    expect(hrefs.every((h) => h!.startsWith('https://acme.portal.test'))).toBe(true);
  });
});
