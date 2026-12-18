import { type Db } from '../db/prisma';

/** The account a customer-portal request is for, resolved from its subdomain. */
export interface Tenant {
  id: string;
  slug: string;
  name: string;
  accentColor: string;
  timeZone: string;
  invoicesEnabled: boolean;
  logoKey: string | null;
  logoContentType: string | null;
  logoUpdatedAt: Date | null;
}

const tenantSelect = {
  id: true,
  slug: true,
  name: true,
  accentColor: true,
  timeZone: true,
  invoicesEnabled: true,
  logoKey: true,
  logoContentType: true,
  logoUpdatedAt: true,
} as const;

/**
 * Looks up active accounts by slug. Inactive accounts resolve exactly like unknown slugs
 * (null), with the same query, so callers cannot tell the two apart.
 *
 * Results, including misses, are cached briefly so a burst of requests for one portal costs
 * one query. Admin changes call `invalidate()`; other processes pick changes up within the
 * cache lifetime (10 seconds by default).
 */
export class TenantResolver {
  private cache = new Map<string, { tenant: Tenant | null; expires: number }>();

  constructor(
    private readonly db: Db,
    private readonly ttlMs: number,
  ) {}

  async bySlug(slug: string): Promise<Tenant | null> {
    const now = Date.now();
    const hit = this.cache.get(slug);
    if (hit && hit.expires > now) return hit.tenant;

    const tenant = await this.db.account.findFirst({
      where: { slug, status: 'ACTIVE' },
      select: tenantSelect,
    });
    if (this.ttlMs > 0) {
      if (this.cache.size > 5_000) this.cache.clear();
      this.cache.set(slug, { tenant, expires: now + this.ttlMs });
    }
    return tenant;
  }

  invalidate(slug?: string): void {
    if (slug) this.cache.delete(slug);
    else this.cache.clear();
  }
}
