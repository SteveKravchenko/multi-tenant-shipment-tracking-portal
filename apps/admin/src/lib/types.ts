import { type CustomerRole, type UserStatus } from '@portal/shared';

export interface Me {
  email: string;
  name: string | null;
}

export interface AuthOptions {
  google: boolean;
  devSignIn: boolean;
  domain: string;
  companyName: string;
}

export type BackfillStatus = 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED' | 'NOT_NEEDED';

export interface TmsCode {
  code: string;
  tmsCustomerName: string | null;
  addedAt: string;
  addedBy: string;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  backfillStatus: BackfillStatus;
}

export interface AccountSummary {
  id: string;
  name: string;
  slug: string;
  status: 'ACTIVE' | 'INACTIVE';
  accentColor: string;
  timeZone: string;
  invoicesEnabled: boolean;
  logoUrl: string | null;
  portalUrl: string;
  createdAt: string;
  statusChangedAt: string | null;
  codes: TmsCode[];
}

export interface AccountListItem extends AccountSummary {
  activeUsers: number;
  invitedUsers: number;
  shipments: number;
  shipmentsLast30Days: number;
  lastCustomerSignInAt: string | null;
}

export interface AccountDetail extends AccountSummary {
  users: { active: number; invited: number; deactivated: number };
  shipments: number;
  shipmentsLast30Days: number;
  lastCustomerSignInAt: string | null;
}

export interface SlugCheck {
  slug: string;
  available: boolean;
  reason?: string;
  portalUrl?: string;
}

export interface CodeCheck {
  code: string;
  found: boolean;
  tmsCustomerName: string | null;
  tmsActive: boolean | null;
  recentLoads: number | null;
  windowDays: number;
  mappedTo: { id: string; name: string; slug: string } | null;
  historyLoad: boolean;
}

export interface UserRow {
  id: string;
  email: string;
  name: string | null;
  role: CustomerRole;
  status: UserStatus;
  invitedAt: string | null;
  activatedAt: string | null;
  deactivatedAt: string | null;
  lastSignInAt: string | null;
  invitationExpiresAt: string | null;
}

export interface UserChange {
  user: UserRow;
  emailSent?: boolean;
  message?: string;
  purpose?: 'INVITE' | 'RESET';
}

export interface HistoryItem {
  id: string;
  at: string;
  actorType: 'STAFF' | 'CUSTOMER' | 'SYSTEM';
  actorEmail: string | null;
  action: string;
  summary: string;
}

export interface HistoryPage {
  items: HistoryItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AlertSetting {
  event: 'PICKED_UP' | 'LATE' | 'DELIVERED';
  label: string;
  description: string;
  enabled: boolean;
  recipientUserIds: string[];
  externalEmails: string[];
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface RecipientOption {
  id: string;
  email: string;
  name: string | null;
  status: 'ACTIVE' | 'INVITED' | 'DEACTIVATED';
}

export interface AlertsResponse {
  items: AlertSetting[];
  users: RecipientOption[];
}
