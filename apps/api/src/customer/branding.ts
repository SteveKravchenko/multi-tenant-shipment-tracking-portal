import { type PublicBranding } from '@portal/shared';
import { type Tenant } from '../http/tenant';

/** What any visitor of a portal may see before signing in. Nothing else about the account. */
export function publicBranding(tenant: Tenant): PublicBranding {
  return {
    name: tenant.name,
    slug: tenant.slug,
    accentColor: tenant.accentColor,
    timeZone: tenant.timeZone,
    logoUrl:
      tenant.logoKey && tenant.logoUpdatedAt
        ? `/api/branding/logo?v=${tenant.logoUpdatedAt.getTime()}`
        : null,
  };
}
