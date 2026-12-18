import { type Config } from '../config';
import { type EmailBrand } from './templates';

export interface BrandSource {
  name: string;
  slug: string;
  accentColor: string;
  logoKey: string | null;
  logoUpdatedAt: Date | null;
}

export function emailBrandFor(account: BrandSource, config: Config): EmailBrand {
  const portalUrl = config.portalOrigin(account.slug);
  return {
    accountName: account.name,
    accentColor: account.accentColor,
    logoUrl:
      account.logoKey && account.logoUpdatedAt
        ? `${portalUrl}/api/branding/logo?v=${account.logoUpdatedAt.getTime()}`
        : null,
    portalUrl,
    companyName: config.companyName,
  };
}
