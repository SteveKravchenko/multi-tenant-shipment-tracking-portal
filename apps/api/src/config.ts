import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0', 'yes', 'no'])
  .transform((v) => v === 'true' || v === '1' || v === 'yes');

const csv = z
  .string()
  .default('')
  .transform((v) =>
    v
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(8080),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().min(1),

  /** Customer portals live at <slug>.<PORTAL_BASE_DOMAIN>; staff at admin.<PORTAL_BASE_DOMAIN>. */
  PORTAL_BASE_DOMAIN: z
    .string()
    .min(3)
    .transform((v) => v.toLowerCase().replace(/\.$/, '')),
  /** Scheme and optional port used when building links (emails, redirects). */
  PUBLIC_URL_SCHEME: z.enum(['http', 'https']).default('https'),
  PUBLIC_URL_PORT: z.coerce.number().int().positive().optional(),
  /** Number of proxy hops in front of the app (1 behind the AWS load balancer). */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),

  COMPANY_NAME: z.string().default('Our Brokerage'),
  SUPPORT_PHONE: z.string().default('(614) 555-0100'),

  /** Secure cookies with the __Host- prefix. Must be true in production. */
  COOKIE_SECURE: bool.optional(),
  SESSION_IDLE_DAYS: z.coerce.number().positive().default(7),
  SESSION_ABSOLUTE_DAYS: z.coerce.number().positive().default(30),

  /** Old single-customer address(es) that redirect, path kept, to LEGACY_REDIRECT_SLUG. */
  LEGACY_HOSTS: csv,
  LEGACY_REDIRECT_SLUG: z.string().optional(),
  LEGACY_REDIRECT_UNTIL: z.coerce.date().optional(),

  /** Password-reset links expire after this many hours; invitations after 72. */
  RESET_TOKEN_HOURS: z.coerce.number().positive().default(2),
  INVITE_TOKEN_HOURS: z.coerce.number().positive().default(72),
  /** Sign-in and reset throttling. Disabled only in tests that do not exercise it. */
  RATE_LIMIT_ENABLED: bool.default('true'),

  /** Seconds an account lookup by slug may be cached in memory (0 disables). */
  TENANT_CACHE_SECONDS: z.coerce.number().min(0).default(10),

  /** TMS REST API. Defaults point at the local TMS sandbox outside production. */
  TMS_BASE_URL: z.string().url().optional(),
  TMS_API_KEY: z.string().min(1).optional(),
  /**
   * The TMS allows 60 calls a minute per key, shared by the sync worker and the web process
   * (document downloads and the admin Check button). Keep the sum at or below 60.
   */
  TMS_SYNC_CALLS_PER_MINUTE: z.coerce.number().int().positive().default(45),
  TMS_WEB_CALLS_PER_MINUTE: z.coerce.number().int().positive().default(15),
  SYNC_INTERVAL_MINUTES: z.coerce.number().positive().default(10),
  SYNC_BACKFILL_DAYS: z.coerce.number().int().positive().default(90),
  /** Backfill pages per run, so history loading never delays the regular sync for long. */
  SYNC_BACKFILL_PAGES_PER_RUN: z.coerce.number().int().positive().default(30),

  /**
   * Email. ses sends through Amazon SES (the default in production); log writes each email to
   * the log instead of sending it (the default elsewhere).
   */
  MAIL_DRIVER: z.enum(['ses', 'log']).optional(),
  /** From address, e.g. tracking@mail.ourportaldomain.com. Must be a verified SES identity. */
  MAIL_FROM: z.string().email().optional(),
  /**
   * Alert emails are sent for events at most this old. Loads loaded by a first-time backfill,
   * or synced late, never send a burst of old news.
   */
  ALERT_LOOKBACK_HOURS: z.coerce.number().positive().default(24),
  /** How long the proof-of-delivery link in a "delivered" email works. */
  POD_LINK_DAYS: z.coerce.number().int().positive().default(30),

  /** Logo storage: s3 in AWS, local folder in development, memory for tests. */
  STORAGE_DRIVER: z.enum(['s3', 'local', 'memory']).default('local'),
  S3_BUCKET: z.string().optional(),
  AWS_REGION: z.string().default('us-east-2'),
  LOCAL_STORAGE_DIR: z.string().default('.storage'),

  /**
   * Staff sign in to admin.<base> with Google, limited to the company Workspace domain
   * (checked on the ID token's hd claim and the email, not only hinted to Google).
   */
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  STAFF_GOOGLE_DOMAIN: z
    .string()
    .min(3)
    .transform((v) => v.toLowerCase())
    .optional(),
  /** Email-only staff sign-in for local development and automated tests. Never in production. */
  STAFF_DEV_SIGN_IN: bool.default('false'),
  STAFF_SESSION_HOURS: z.coerce.number().positive().default(12),
  STAFF_IDLE_HOURS: z.coerce.number().positive().default(2),

  /** Built single-page apps served by the API in production. */
  WEB_DIST_DIR: z.string().optional(),
  ADMIN_DIST_DIR: z.string().optional(),
});

export type Config = ReturnType<typeof loadConfig>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${issues}`);
  }
  const c = parsed.data;
  const isProduction = c.NODE_ENV === 'production';
  const cookieSecure = c.COOKIE_SECURE ?? isProduction;
  if (isProduction && !cookieSecure) {
    throw new Error('COOKIE_SECURE cannot be false in production');
  }
  if (isProduction && c.PUBLIC_URL_SCHEME !== 'https') {
    throw new Error('PUBLIC_URL_SCHEME must be https in production');
  }
  if (c.LEGACY_HOSTS.length > 0 && !c.LEGACY_REDIRECT_SLUG) {
    throw new Error('LEGACY_REDIRECT_SLUG is required when LEGACY_HOSTS is set');
  }

  if (isProduction && (!c.TMS_BASE_URL || !c.TMS_API_KEY)) {
    throw new Error('TMS_BASE_URL and TMS_API_KEY are required in production');
  }
  if (c.TMS_SYNC_CALLS_PER_MINUTE + c.TMS_WEB_CALLS_PER_MINUTE > 60 && isProduction) {
    throw new Error('TMS_SYNC_CALLS_PER_MINUTE + TMS_WEB_CALLS_PER_MINUTE must not exceed 60');
  }

  if (isProduction && (!c.GOOGLE_CLIENT_ID || !c.GOOGLE_CLIENT_SECRET || !c.STAFF_GOOGLE_DOMAIN)) {
    throw new Error(
      'GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and STAFF_GOOGLE_DOMAIN are required in production',
    );
  }
  if (isProduction && c.STAFF_DEV_SIGN_IN) {
    throw new Error('STAFF_DEV_SIGN_IN cannot be enabled in production');
  }

  const mailDriver = c.MAIL_DRIVER ?? (isProduction ? 'ses' : 'log');
  if (isProduction && mailDriver !== 'ses') {
    throw new Error('MAIL_DRIVER must be ses in production');
  }
  if (mailDriver === 'ses' && !c.MAIL_FROM) {
    throw new Error('MAIL_FROM is required when MAIL_DRIVER is ses');
  }

  if (c.STORAGE_DRIVER === 's3' && !c.S3_BUCKET) {
    throw new Error('S3_BUCKET is required when STORAGE_DRIVER is s3');
  }

  const portSuffix = c.PUBLIC_URL_PORT ? `:${c.PUBLIC_URL_PORT}` : '';

  return {
    env: c.NODE_ENV,
    isProduction,
    isTest: c.NODE_ENV === 'test',
    port: c.PORT,
    logLevel: c.LOG_LEVEL,
    databaseUrl: c.DATABASE_URL,
    baseDomain: c.PORTAL_BASE_DOMAIN,
    adminHost: `admin.${c.PORTAL_BASE_DOMAIN}`,
    trustProxyHops: c.TRUST_PROXY_HOPS,
    companyName: c.COMPANY_NAME,
    supportPhone: c.SUPPORT_PHONE,
    cookieSecure,
    sessionIdleMs: c.SESSION_IDLE_DAYS * 24 * 3600 * 1000,
    sessionAbsoluteMs: c.SESSION_ABSOLUTE_DAYS * 24 * 3600 * 1000,
    legacy: {
      hosts: c.LEGACY_HOSTS,
      targetSlug: c.LEGACY_REDIRECT_SLUG,
      until: c.LEGACY_REDIRECT_UNTIL,
    },
    tenantCacheMs: c.TENANT_CACHE_SECONDS * 1000,
    resetTokenMs: c.RESET_TOKEN_HOURS * 3600 * 1000,
    inviteTokenMs: c.INVITE_TOKEN_HOURS * 3600 * 1000,
    rateLimitEnabled: c.RATE_LIMIT_ENABLED,
    tms: {
      baseUrl: c.TMS_BASE_URL ?? 'http://localhost:4010',
      apiKey: c.TMS_API_KEY ?? 'sandbox-key',
      syncCallsPerMinute: c.TMS_SYNC_CALLS_PER_MINUTE,
      webCallsPerMinute: c.TMS_WEB_CALLS_PER_MINUTE,
    },
    sync: {
      intervalMs: c.SYNC_INTERVAL_MINUTES * 60_000,
      backfillDays: c.SYNC_BACKFILL_DAYS,
      backfillPagesPerRun: c.SYNC_BACKFILL_PAGES_PER_RUN,
    },
    storage: {
      driver: c.STORAGE_DRIVER,
      bucket: c.S3_BUCKET,
      region: c.AWS_REGION,
      localDir: c.LOCAL_STORAGE_DIR,
    },
    awsRegion: c.AWS_REGION,
    mail: {
      driver: mailDriver,
      from: c.MAIL_FROM ?? `tracking@${c.PORTAL_BASE_DOMAIN}`,
    },
    alerts: {
      lookbackMs: c.ALERT_LOOKBACK_HOURS * 3600 * 1000,
      podLinkMs: c.POD_LINK_DAYS * 24 * 3600 * 1000,
    },
    staff: {
      googleClientId: c.GOOGLE_CLIENT_ID,
      googleClientSecret: c.GOOGLE_CLIENT_SECRET,
      /** Company Google Workspace domain; staff emails must be on it. */
      domain: c.STAFF_GOOGLE_DOMAIN ?? 'example.com',
      devSignIn: c.STAFF_DEV_SIGN_IN && !isProduction,
      sessionMs: c.STAFF_SESSION_HOURS * 3600 * 1000,
      idleMs: c.STAFF_IDLE_HOURS * 3600 * 1000,
    },
    webDistDir: c.WEB_DIST_DIR,
    adminDistDir: c.ADMIN_DIST_DIR,
    /** https://acme.ourportaldomain.com */
    portalOrigin(slug: string): string {
      return `${c.PUBLIC_URL_SCHEME}://${slug}.${c.PORTAL_BASE_DOMAIN}${portSuffix}`;
    },
    adminOrigin(): string {
      return `${c.PUBLIC_URL_SCHEME}://admin.${c.PORTAL_BASE_DOMAIN}${portSuffix}`;
    },
    /** Origin a browser sends for a page served from `host` (host may include a port). */
    originForHost(host: string): string {
      return `${c.PUBLIC_URL_SCHEME}://${host}`;
    },
  };
}
