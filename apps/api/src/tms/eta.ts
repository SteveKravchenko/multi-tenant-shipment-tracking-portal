import { type ShipmentStatus } from '../generated/prisma/client';

/**
 * ETA and lateness. This is the portal's existing ETA logic; the multi-tenant work does not
 * change it.
 */
export const LATE_GRACE_MS = 30 * 60 * 1000;

export interface EtaInput {
  status: ShipmentStatus;
  tmsEta: Date | null;
  tmsLateFlag: boolean;
  arrivedAtDelivery: Date | null;
  deliveryAppointmentStart: Date | null;
  deliveryAppointmentEnd: Date | null;
}

export function evaluateEta(input: EtaInput, now: Date): { eta: Date | null; isLate: boolean } {
  if (input.status === 'CANCELLED') return { eta: null, isLate: false };
  const deadline = input.deliveryAppointmentEnd ?? input.deliveryAppointmentStart;
  const deadlineWithGrace = deadline ? deadline.getTime() + LATE_GRACE_MS : null;

  if (input.status === 'DELIVERED' || input.arrivedAtDelivery) {
    const arrival = input.arrivedAtDelivery ?? input.tmsEta;
    return {
      eta: arrival,
      isLate: Boolean(arrival && deadlineWithGrace && arrival.getTime() > deadlineWithGrace),
    };
  }

  const eta = input.tmsEta ?? deadline;
  const late =
    input.tmsLateFlag ||
    Boolean(eta && deadlineWithGrace && eta.getTime() > deadlineWithGrace) ||
    Boolean(deadlineWithGrace && now.getTime() > deadlineWithGrace);
  return { eta, isLate: late };
}
