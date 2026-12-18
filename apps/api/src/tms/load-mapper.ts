import { type ShipmentStatus } from '../generated/prisma/client';
import { evaluateEta } from './eta';
import { mapTmsStatus } from './status-mapping';
import { type TmsLoad } from './types';

const d = (v: string | null | undefined) => (v ? new Date(v) : null);

/** Shipment columns the sync job writes. Never includes the account (stamped once). */
export interface ShipmentFields {
  loadNumber: string;
  poNumber: string | null;
  bolNumber: string | null;
  customerReference: string | null;
  status: ShipmentStatus;
  tmsStatus: string;
  originName: string | null;
  originCity: string;
  originState: string;
  originPostalCode: string | null;
  destinationName: string | null;
  destinationCity: string;
  destinationState: string;
  destinationPostalCode: string | null;
  pickupAppointmentStart: Date | null;
  pickupAppointmentEnd: Date | null;
  deliveryAppointmentStart: Date | null;
  deliveryAppointmentEnd: Date | null;
  pickedUpAt: Date | null;
  deliveredAt: Date | null;
  eta: Date | null;
  isLate: boolean;
  lastLocationCity: string | null;
  lastLocationState: string | null;
  lastLocationAt: Date | null;
  equipmentType: string | null;
  weightLbs: number | null;
  pieces: number | null;
  tmsUpdatedAt: Date;
}

export interface EventFields {
  tmsEventId: string;
  status: ShipmentStatus | null;
  description: string;
  occurredAt: Date;
  city: string | null;
  state: string | null;
}

export function mapLoad(
  load: TmsLoad,
  now: Date,
  previousStatus?: ShipmentStatus,
): { fields: ShipmentFields; events: EventFields[] } {
  const status = mapTmsStatus(load.status) ?? previousStatus ?? 'TENDERED';
  const pickedUpAt = d(load.origin.departedAt);
  const delivered = status === 'DELIVERED';
  const deliveredAt = delivered
    ? (d(load.destination.departedAt) ?? d(load.destination.arrivedAt))
    : null;
  const { eta, isLate } = evaluateEta(
    {
      status,
      tmsEta: d(load.eta),
      tmsLateFlag: load.lateFlag,
      arrivedAtDelivery: d(load.destination.arrivedAt),
      deliveryAppointmentStart: d(load.destination.appointmentStart),
      deliveryAppointmentEnd: d(load.destination.appointmentEnd),
    },
    now,
  );

  return {
    fields: {
      loadNumber: load.loadNumber,
      poNumber: load.poNumber ?? null,
      bolNumber: load.bolNumber ?? null,
      customerReference: load.customerReference ?? null,
      status,
      tmsStatus: load.status,
      originName: load.origin.name ?? null,
      originCity: load.origin.city,
      originState: load.origin.state,
      originPostalCode: load.origin.postalCode ?? null,
      destinationName: load.destination.name ?? null,
      destinationCity: load.destination.city,
      destinationState: load.destination.state,
      destinationPostalCode: load.destination.postalCode ?? null,
      pickupAppointmentStart: d(load.origin.appointmentStart),
      pickupAppointmentEnd: d(load.origin.appointmentEnd),
      deliveryAppointmentStart: d(load.destination.appointmentStart),
      deliveryAppointmentEnd: d(load.destination.appointmentEnd),
      pickedUpAt,
      deliveredAt,
      eta,
      isLate,
      lastLocationCity: load.lastLocation?.city ?? null,
      lastLocationState: load.lastLocation?.state ?? null,
      lastLocationAt: d(load.lastLocation?.at),
      equipmentType: load.equipmentType ?? null,
      weightLbs: load.weightLbs ?? null,
      pieces: load.pieces ?? null,
      tmsUpdatedAt: new Date(load.updatedAt),
    },
    events: load.events.map((e) => ({
      tmsEventId: e.id,
      status: mapTmsStatus(e.code),
      description: e.description,
      occurredAt: new Date(e.occurredAt),
      city: e.city ?? null,
      state: e.state ?? null,
    })),
  };
}
