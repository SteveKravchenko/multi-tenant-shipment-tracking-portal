import { type ShipmentStatus } from '../generated/prisma/client';

/**
 * TMS status codes to the statuses customers see. This is the portal's existing mapping;
 * the multi-tenant work does not change it.
 */
const STATUS_MAP: Record<string, ShipmentStatus> = {
  AVAILABLE: 'TENDERED',
  COVERED: 'TENDERED',
  DISPATCHED: 'DISPATCHED',
  AT_SHIPPER: 'AT_PICKUP',
  LOADED: 'IN_TRANSIT',
  IN_TRANSIT: 'IN_TRANSIT',
  AT_CONSIGNEE: 'AT_DELIVERY',
  DELIVERED: 'DELIVERED',
  EMPTY: 'DELIVERED',
  CANCELLED: 'CANCELLED',
  TONU: 'CANCELLED',
};

export function mapTmsStatus(tmsStatus: string): ShipmentStatus | null {
  return STATUS_MAP[tmsStatus.trim().toUpperCase()] ?? null;
}
