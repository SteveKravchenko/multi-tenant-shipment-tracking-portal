import { describe, expect, it } from 'vitest';
import { evaluateEta } from './eta';

const appt = new Date('2026-12-01T18:00:00Z');
const base = {
  status: 'IN_TRANSIT' as const,
  tmsEta: null,
  tmsLateFlag: false,
  arrivedAtDelivery: null,
  deliveryAppointmentStart: new Date(appt.getTime() - 2 * 3600_000),
  deliveryAppointmentEnd: appt,
};
const before = new Date('2026-12-01T10:00:00Z');

describe('evaluateEta', () => {
  it('is on time when the ETA is inside the appointment', () => {
    expect(evaluateEta({ ...base, tmsEta: new Date('2026-12-01T17:00:00Z') }, before)).toEqual({
      eta: new Date('2026-12-01T17:00:00Z'),
      isLate: false,
    });
  });

  it('is late when the ETA is past the appointment plus 30 minutes', () => {
    const r = evaluateEta({ ...base, tmsEta: new Date('2026-12-01T18:45:00Z') }, before);
    expect(r.isLate).toBe(true);
  });

  it('is late when the TMS flags it', () => {
    expect(evaluateEta({ ...base, tmsLateFlag: true }, before).isLate).toBe(true);
  });

  it('is late when the appointment has passed without arrival', () => {
    expect(evaluateEta(base, new Date('2026-12-01T19:00:00Z')).isLate).toBe(true);
  });

  it('uses the arrival for delivered loads', () => {
    const arrived = new Date('2026-12-01T17:30:00Z');
    expect(
      evaluateEta({ ...base, status: 'DELIVERED', arrivedAtDelivery: arrived }, before),
    ).toEqual({ eta: arrived, isLate: false });
  });

  it('has no ETA for cancelled loads', () => {
    expect(evaluateEta({ ...base, status: 'CANCELLED' }, before)).toEqual({
      eta: null,
      isLate: false,
    });
  });
});
