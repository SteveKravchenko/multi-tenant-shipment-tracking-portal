/** Domain vocabulary shared by the API, the customer portal and the admin dashboard. */

export const SHIPMENT_STATUSES = [
  'TENDERED',
  'DISPATCHED',
  'AT_PICKUP',
  'IN_TRANSIT',
  'AT_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export const SHIPMENT_STATUS_LABELS: Record<ShipmentStatus, string> = {
  TENDERED: 'Tendered',
  DISPATCHED: 'Dispatched',
  AT_PICKUP: 'At pickup',
  IN_TRANSIT: 'In transit',
  AT_DELIVERY: 'At delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

export const DOCUMENT_TYPES = ['BOL', 'POD', 'INVOICE', 'RATE_CONFIRMATION', 'OTHER'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  BOL: 'Bill of lading',
  POD: 'Proof of delivery',
  INVOICE: 'Invoice',
  RATE_CONFIRMATION: 'Rate confirmation',
  OTHER: 'Other',
};

export const CUSTOMER_ROLES = ['CUSTOMER_ADMIN', 'CUSTOMER_USER'] as const;
export type CustomerRole = (typeof CUSTOMER_ROLES)[number];

export const CUSTOMER_ROLE_LABELS: Record<CustomerRole, string> = {
  CUSTOMER_ADMIN: 'Customer admin',
  CUSTOMER_USER: 'Customer user',
};

export const USER_STATUSES = ['INVITED', 'ACTIVE', 'DEACTIVATED'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const ALERT_EVENTS = ['PICKED_UP', 'LATE', 'DELIVERED'] as const;
export type AlertEvent = (typeof ALERT_EVENTS)[number];

export const ALERT_EVENT_LABELS: Record<AlertEvent, string> = {
  PICKED_UP: 'Picked up',
  LATE: 'Running late',
  DELIVERED: 'Delivered',
};

/** What the sign-in page needs before anyone signs in. */
export interface PublicBranding {
  name: string;
  slug: string;
  accentColor: string;
  logoUrl: string | null;
  timeZone: string;
}

/** TMS customer codes are compared case-insensitively and stored upper-case. */
export function normalizeTmsCode(code: string): string {
  return code.trim().toUpperCase();
}

export const TMS_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,31}$/;

export function isValidTmsCode(code: string): boolean {
  return TMS_CODE_PATTERN.test(normalizeTmsCode(code));
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && EMAIL_PATTERN.test(normalizeEmail(email));
}
