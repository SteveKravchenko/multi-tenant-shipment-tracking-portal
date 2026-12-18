import { defineConfig } from 'prisma/config';

/**
 * Settings for the Prisma CLI (generate, migrate). The CLI does not read `.env` files, so the
 * URLs come from the environment. DATABASE_URL is optional here because `prisma generate`
 * runs in builds without a database; `prisma migrate deploy` stops with an error without it.
 * SHADOW_DATABASE_URL is only for `prisma migrate diff --from-migrations` (the CI drift check).
 */
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    url: process.env.DATABASE_URL,
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
