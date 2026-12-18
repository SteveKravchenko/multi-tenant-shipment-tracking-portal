import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { CONNECTION_TIMEOUT_MS, pgPoolConfig } from './pg-config';

/** What node-postgres itself ends up using once it has merged the URL with our settings. */
function effective(databaseUrl: string) {
  const client = new pg.Client(pgPoolConfig(databaseUrl));
  const params = client as unknown as {
    ssl: unknown;
    host: string;
    port: number;
    user: string;
    password: string;
    database: string;
  };
  return {
    ssl: params.ssl,
    host: params.host,
    port: params.port,
    user: params.user,
    password: params.password,
    database: params.database,
  };
}

describe('pgPoolConfig', () => {
  it('connects without TLS when the URL has no sslmode', () => {
    const config = pgPoolConfig('postgresql://portal:portal@postgres:5432/portal');
    expect(config.ssl).toBe(false);
    expect(config.connectionTimeoutMillis).toBe(CONNECTION_TIMEOUT_MS);
    expect(effective('postgresql://portal:portal@postgres:5432/portal').ssl).toBe(false);
  });

  it('keeps the libpq meaning of sslmode=require: encrypted, certificate not checked', () => {
    // The URL deploy.sh writes for RDS, with a password that needed escaping.
    const url =
      'postgresql://portal_admin:p%40ss%2Fw%3Ard%3F%23@db.internal:5432/portal?sslmode=require';
    expect(pgPoolConfig(url).connectionString).not.toContain('sslmode');
    expect(effective(url)).toEqual({
      ssl: { rejectUnauthorized: false },
      host: 'db.internal',
      port: 5432,
      user: 'portal_admin',
      password: 'p@ss/w:rd?#',
      database: 'portal',
    });
  });

  it('checks the certificate with sslmode=verify-full', () => {
    expect(effective('postgresql://u:p@db.internal:5432/portal?sslmode=verify-full').ssl).toEqual({
      rejectUnauthorized: true,
    });
  });

  it('keeps other URL parameters', () => {
    const config = pgPoolConfig(
      'postgresql://u:p@h:5432/d?sslmode=require&application_name=portal-api',
    );
    expect(config.connectionString).toBe('postgresql://u:p@h:5432/d?application_name=portal-api');
  });

  it.each(['prefer', 'allow', 'verify-ca', 'nonsense'])('refuses sslmode=%s', (mode) => {
    expect(() => pgPoolConfig(`postgresql://u:p@h:5432/d?sslmode=${mode}`)).toThrow(
      `sslmode=${mode} is not supported`,
    );
  });

  it('refuses a missing or malformed URL', () => {
    expect(() => pgPoolConfig(undefined)).toThrow('DATABASE_URL is not set');
    expect(() => pgPoolConfig('')).toThrow('DATABASE_URL is not set');
    expect(() => pgPoolConfig('not a url')).toThrow('not a valid URL');
    expect(() => pgPoolConfig('mysql://u:p@h:3306/d')).toThrow('must start with postgresql://');
  });
});
