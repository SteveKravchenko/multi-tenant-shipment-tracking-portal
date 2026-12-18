import { type Tenant } from './tenant';

export interface CustomerPrincipal {
  userId: string;
  accountId: string;
  email: string;
  name: string | null;
  role: 'CUSTOMER_ADMIN' | 'CUSTOMER_USER';
  sessionId: string;
}

export interface StaffPrincipal {
  staffUserId: string;
  email: string;
  name: string | null;
  sessionId: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set on customer-portal hosts only, from the subdomain. */
      tenant?: Tenant;
      /** Set when a customer session for this very account is present. */
      customer?: CustomerPrincipal;
      /** Set on the admin host when a staff session is present. */
      staff?: StaffPrincipal;
    }
  }
}

export {};
