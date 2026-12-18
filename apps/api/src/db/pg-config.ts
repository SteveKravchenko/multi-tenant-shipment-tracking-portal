import { type PoolConfig } from 'pg';

/** The `sslmode` values DATABASE_URL may use, and what each one means here. */
const SSL_MODES = {
  /** No TLS. Local development, CI and docker compose. */
  disable: false,
  /** TLS, without checking the server certificate (libpq's `require`, as Prisma 6 used it). */
  require: { rejectUnauthorized: false },
  /** TLS, and the certificate must be valid for the host. Add the RDS CA bundle with NODE_EXTRA_CA_CERTS. */
  'verify-full': { rejectUnauthorized: true },
} as const satisfies Record<string, PoolConfig['ssl']>;

/** How long a query waits for a connection from the pool, or for a new one to open. */
export const CONNECTION_TIMEOUT_MS = 10_000;

/**
 * node-postgres pool settings for Prisma's driver adapter, from DATABASE_URL.
 *
 * TLS is set from `sslmode` here instead of by node-postgres, which treats `require` as
 * `verify-full`. Production uses `sslmode=require`, and under that reading its connections to
 * RDS would fail, because the RDS certificate authority is not one Node trusts by default.
 * Modes other than disable, require and verify-full are refused, so that a URL never means
 * something different from what it says.
 */
export function pgPoolConfig(databaseUrl: string | undefined): PoolConfig {
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not set');
  }
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error('DATABASE_URL is not a valid URL');
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new Error('DATABASE_URL must start with postgresql://');
  }

  const mode = url.searchParams.get('sslmode') ?? 'disable';
  if (!Object.hasOwn(SSL_MODES, mode)) {
    throw new Error(
      `DATABASE_URL: sslmode=${mode} is not supported; use disable, require or verify-full`,
    );
  }
  url.searchParams.delete('sslmode');

  return {
    connectionString: url.toString(),
    ssl: SSL_MODES[mode as keyof typeof SSL_MODES],
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
  };
}
