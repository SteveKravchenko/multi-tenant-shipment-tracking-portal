import type { CustomerRole, PublicBranding, ShipmentStatus } from '@portal/shared';

export type Branding = PublicBranding;

export interface Me {
  user: { id: string; email: string; name: string | null; role: CustomerRole };
  account: { name: string; slug: string; timeZone: string; invoicesEnabled: boolean };
}

export interface Place {
  name: string | null;
  city: string;
  state: string;
  postalCode?: string | null;
}

export interface ShipmentSummary {
  id: string;
  loadNumber: string;
  poNumber: string | null;
  bolNumber: string | null;
  customerReference: string | null;
  status: ShipmentStatus;
  isLate: boolean;
  origin: Place;
  destination: Place;
  pickupAppointmentStart: string | null;
  deliveryAppointmentStart: string | null;
  pickedUpAt: string | null;
  deliveredAt: string | null;
  eta: string | null;
}

export interface ShipmentDetail extends ShipmentSummary {
  pickupAppointmentEnd: string | null;
  deliveryAppointmentEnd: string | null;
  lastLocation: { city: string; state: string | null; at: string | null } | null;
  equipmentType: string | null;
  weightLbs: number | null;
  pieces: number | null;
  updatedAt: string;
  timeline: Array<{
    id: string;
    status: ShipmentStatus | null;
    description: string;
    occurredAt: string;
    city: string | null;
    state: string | null;
  }>;
}

export interface ShipmentPage {
  items: ShipmentSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export interface DocumentItem {
  id: string;
  type: string;
  label: string;
  fileName: string;
}
