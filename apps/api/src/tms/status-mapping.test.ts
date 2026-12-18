import { describe, expect, it } from 'vitest';
import { mapTmsStatus } from './status-mapping';

describe('mapTmsStatus', () => {
  it('maps TMS codes to customer statuses', () => {
    expect(mapTmsStatus('COVERED')).toBe('TENDERED');
    expect(mapTmsStatus('AT_SHIPPER')).toBe('AT_PICKUP');
    expect(mapTmsStatus('loaded')).toBe('IN_TRANSIT');
    expect(mapTmsStatus('AT_CONSIGNEE')).toBe('AT_DELIVERY');
    expect(mapTmsStatus('DELIVERED')).toBe('DELIVERED');
    expect(mapTmsStatus('TONU')).toBe('CANCELLED');
    expect(mapTmsStatus('SOMETHING_NEW')).toBeNull();
  });
});
