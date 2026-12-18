/**
 * Development and staging demo data: two customer portals backed by the TMS sandbox.
 *
 *   npm run seed:dev -w @portal/api        (from a checkout)
 *   node dist/seed-dev.js                  (in the container image)
 *
 * Creates (or updates) accounts "acme" and "globex", their TMS codes and logos, and one
 * customer admin and one customer user each (password: "tracking-demo-1"), then runs one sync
 * so the portals have freight to show. Never run this against production; on staging
 * (NODE_ENV=production) it also needs ALLOW_DEMO_DATA=true.
 */
import { hashPassword } from '../src/auth/passwords';
import { storeLogo } from '../src/branding/logo-service';
import { loadConfig } from '../src/config';
import { prisma } from '../src/db/prisma';
import { SlidingWindowLimiter } from '../src/lib/rate-limiter';
import { createLogger } from '../src/logger';
import { createObjectStore } from '../src/storage/create';
import { DEFAULT_SYNC_OPTIONS, SyncService } from '../src/sync/sync-service';
import { TmsHttpClient } from '../src/tms/client';

const config = loadConfig();
// Staging runs with NODE_ENV=production, so it must opt in explicitly.
if (config.isProduction && process.env.ALLOW_DEMO_DATA !== 'true') {
  console.error(
    'Refusing to seed demo data with NODE_ENV=production (set ALLOW_DEMO_DATA=true on staging).',
  );
  process.exit(1);
}

const PASSWORD = 'tracking-demo-1';

const logo = (text: string, color: string) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 56"><rect x="0" y="8" width="40" height="40" rx="8" fill="${color}"/><path d="M10 34 L20 18 L30 34 Z" fill="#fff"/><text x="50" y="38" font-family="Arial, sans-serif" font-size="26" font-weight="700" fill="${color}">${text}</text></svg>`,
  );

const demo = [
  {
    slug: 'acme',
    name: 'Acme Foods',
    accentColor: '#0f766e',
    timeZone: 'America/New_York',
    invoicesEnabled: true,
    codes: ['ACME01', 'ACME02'],
    logo: logo('Acme Foods', '#0f766e'),
    people: [
      ['dana.admin@acme.example', 'Dana Whitfield', 'CUSTOMER_ADMIN'],
      ['sam.user@acme.example', 'Sam Ortiz', 'CUSTOMER_USER'],
    ],
  },
  {
    slug: 'globex',
    name: 'Globex Industrial',
    accentColor: '#9f1239',
    timeZone: 'America/Chicago',
    invoicesEnabled: false,
    codes: ['GLOBEX01'],
    logo: logo('GLOBEX', '#9f1239'),
    people: [
      ['lee.admin@globex.example', 'Lee Park', 'CUSTOMER_ADMIN'],
      ['kim.user@globex.example', 'Kim Novak', 'CUSTOMER_USER'],
    ],
  },
] as const;

async function main() {
  const storage = createObjectStore(config);
  const passwordHash = await hashPassword(PASSWORD);

  for (const d of demo) {
    const account = await prisma.account.upsert({
      where: { slug: d.slug },
      create: {
        slug: d.slug,
        name: d.name,
        accentColor: d.accentColor,
        timeZone: d.timeZone,
        invoicesEnabled: d.invoicesEnabled,
      },
      update: {
        name: d.name,
        accentColor: d.accentColor,
        timeZone: d.timeZone,
        invoicesEnabled: d.invoicesEnabled,
        status: 'ACTIVE',
      },
    });
    const stored = await storeLogo(storage, account.id, d.logo);
    await prisma.account.update({
      where: { id: account.id },
      data: { logoKey: stored.key, logoContentType: stored.contentType, logoUpdatedAt: new Date() },
    });

    for (const code of d.codes) {
      await prisma.tmsCode.upsert({
        where: { code },
        create: { code, accountId: account.id, addedBy: 'seed', backfillStatus: 'PENDING' },
        update: {},
      });
      const history = await prisma.tmsCodeAssignment.count({ where: { code } });
      if (!history) {
        await prisma.tmsCodeAssignment.create({
          data: { code, accountId: account.id, assignedBy: 'seed' },
        });
      }
    }

    for (const [email, name, role] of d.people) {
      await prisma.user.upsert({
        where: { accountId_email: { accountId: account.id, email } },
        create: {
          accountId: account.id,
          email,
          name,
          role,
          status: 'ACTIVE',
          passwordHash,
          activatedAt: new Date(),
        },
        update: { name, role, status: 'ACTIVE', passwordHash },
      });
    }
    console.log(`  ${config.portalOrigin(d.slug)}  (${d.codes.join(', ')})`);
  }

  console.log('Syncing from the TMS sandbox…');
  const tms = new TmsHttpClient({
    baseUrl: config.tms.baseUrl,
    apiKey: config.tms.apiKey,
    limiter: new SlidingWindowLimiter(config.tms.syncCallsPerMinute),
  });
  const sync = new SyncService(prisma, tms, createLogger('warn'), {
    ...DEFAULT_SYNC_OPTIONS,
    backfillPagesPerRun: 100,
  });
  const summary = await sync.runOnce('seed');
  console.log(`  ${summary.loadsUpserted} loads, ${summary.errors.length} errors`);
  console.log(`Demo users (password "${PASSWORD}"):`);
  for (const d of demo)
    for (const [email, , role] of d.people) console.log(`  ${d.slug}: ${email} (${role})`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
