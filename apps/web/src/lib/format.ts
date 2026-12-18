import {
  formatDate,
  formatDateTime,
  SHIPMENT_STATUS_LABELS,
  type ShipmentStatus,
} from '@portal/shared';
import { type Place } from './types';

export const dateTime = (value: string | null | undefined, tz: string) =>
  value ? formatDateTime(value, tz) : '—';

export const date = (value: string | null | undefined, tz: string) =>
  value ? formatDate(value, tz) : '—';

export const place = (p: Place) => `${p.city}, ${p.state}`;

export const statusLabel = (s: ShipmentStatus) => SHIPMENT_STATUS_LABELS[s];

/** Only redirect to paths on this portal after sign-in. */
export function safeNext(next: string | null): string {
  if (!next || !next.startsWith('/') || next.startsWith('//')) return '/';
  return next;
}
