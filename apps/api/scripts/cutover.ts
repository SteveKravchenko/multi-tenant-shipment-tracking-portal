/**
 * First-customer move from the legacy single-customer portal. See docs/cutover.md.
 *
 *   npx tsx scripts/cutover.ts <command> ...      (from a checkout)
 *   node dist/cutover.js <command> ...            (in the container image)
 *
 * Commands:
 *   check           --file export.json                 validate against this database and the TMS
 *   import          --file export.json [--logo logo.png] [--dry-run]
 *   status          --slug <subdomain>                 history load progress, users, shipments
 *   enable-alerts   --file export.json [--force]       turn on the alerts that were on before
 *   verify          --file export.json                 compare the database with the export
 *   verify-redirect --from https://old.example.com --to https://<slug>.<base> [--path /x]
 *
 * Exit code 0 means success; 1 means problems were found (they are printed).
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { storeLogo } from '../src/branding/logo-service';
import { loadConfig } from '../src/config';
import {
  type CutoverPlan,
  CutoverError,
  cutoverStatus,
  enableAlerts,
  importFirstCustomer,
  planCutover,
  verifyCutover,
} from '../src/cutover/first-customer';
import { checkLegacyRedirect } from '../src/cutover/redirect-check';
import { type LegacyExport, parseLegacyExport } from '../src/cutover/legacy-export';
import { prisma } from '../src/db/prisma';
import { SlidingWindowLimiter } from '../src/lib/rate-limiter';
import { createObjectStore } from '../src/storage/create';
import { TmsHttpClient } from '../src/tms/client';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    file: { type: 'string' },
    logo: { type: 'string' },
    slug: { type: 'string' },
    from: { type: 'string' },
    to: { type: 'string' },
    path: { type: 'string', multiple: true },
    'dry-run': { type: 'boolean', default: false },
    force: { type: 'boolean', default: false },
  },
});
const command = positionals[0];

function readExport(): LegacyExport {
  if (!values.file) throw new Error('Pass --file <export.json>.');
  return parseLegacyExport(JSON.parse(readFileSync(values.file, 'utf8')));
}

function printPlan(plan: CutoverPlan) {
  const a = plan.account;
  console.log(`Account   ${a.name} at "${a.slug}", ${a.accentColor}, ${a.timeZone}`);
  console.log(`          invoices ${a.invoicesEnabled ? 'shown' : 'hidden'}`);
  for (const c of plan.codes) {
    console.log(
      `TMS code  ${c.code} (${c.tmsCustomerName ?? 'unknown'})${c.loadHistory ? ', loads 90 days of history' : ''}`,
    );
  }
  const by = (s: string) => plan.users.filter((u) => u.status === s).length;
  const admins = plan.users.filter((u) => u.role === 'CUSTOMER_ADMIN').length;
  console.log(
    `Users     ${plan.users.length} (${admins} admins; ${by('ACTIVE')} active, ${by('INVITED')} without a password, ${by('DEACTIVATED')} deactivated)`,
  );
  for (const al of plan.alerts) {
    console.log(
      `Alert     ${al.event.padEnd(9)} ${al.enabledInLegacy ? 'on ' : 'off'}  ${al.userEmails.length} users, ${al.externalEmails.length} outside addresses`,
    );
  }
  for (const n of plan.notes) console.log(`Note      ${n}`);
  for (const p of plan.problems) console.log(`PROBLEM   ${p}`);
}

async function main(): Promise<number> {
  const config = loadConfig();
  const tms = new TmsHttpClient({
    baseUrl: config.tms.baseUrl,
    apiKey: config.tms.apiKey,
    limiter: new SlidingWindowLimiter(config.tms.webCallsPerMinute),
  });

  switch (command) {
    case 'check': {
      const plan = await planCutover(prisma, tms, readExport());
      printPlan(plan);
      console.log(plan.problems.length ? '\nNot ready.' : '\nReady to import.');
      return plan.problems.length ? 1 : 0;
    }

    case 'import': {
      const data = readExport();
      const logo = values.logo ? readFileSync(values.logo) : null;
      try {
        const { accountId, plan, saved } = await importFirstCustomer(prisma, tms, data, {
          dryRun: values['dry-run'],
        });
        printPlan(plan);
        if (!saved) {
          console.log('\nDry run: everything checked and written, then rolled back.');
          return 0;
        }
        if (logo) {
          const stored = await storeLogo(createObjectStore(config), accountId, logo);
          await prisma.account.update({
            where: { id: accountId },
            data: {
              logoKey: stored.key,
              logoContentType: stored.contentType,
              logoUpdatedAt: new Date(),
            },
          });
          console.log(`Logo      stored (${stored.contentType})`);
        }
        console.log(
          `\nImported. Portal: ${config.portalOrigin(plan.account.slug)} (live within a minute)`,
        );
        console.log('Alerts are off. Run "enable-alerts" once "status" shows the history loaded.');
        return 0;
      } catch (err) {
        if (err instanceof CutoverError) {
          for (const p of err.problems) console.log(`PROBLEM   ${p}`);
          return 1;
        }
        throw err;
      }
    }

    case 'status': {
      if (!values.slug) throw new Error('Pass --slug <subdomain>.');
      const s = await cutoverStatus(prisma, values.slug);
      if (!s) {
        console.log(`No account with the subdomain "${values.slug}".`);
        return 1;
      }
      console.log(JSON.stringify(s, null, 2));
      return 0;
    }

    case 'enable-alerts': {
      try {
        const done = await enableAlerts(prisma, readExport(), { force: values.force });
        for (const line of done) console.log(line);
        if (done.length === 0) console.log('Nothing to turn on.');
        return 0;
      } catch (err) {
        if (err instanceof CutoverError) {
          for (const p of err.problems) console.log(`PROBLEM   ${p}`);
          return 1;
        }
        throw err;
      }
    }

    case 'verify': {
      const diffs = await verifyCutover(prisma, readExport());
      for (const d of diffs) console.log(`DIFFERENT ${d}`);
      console.log(diffs.length ? '\nThe import does not match the export.' : 'Matches the export.');
      return diffs.length ? 1 : 0;
    }

    case 'verify-redirect': {
      if (!values.from || !values.to) throw new Error('Pass --from <old origin> --to <portal>.');
      const results = await checkLegacyRedirect(values.from, values.to, values.path);
      for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'}  ${r.path}  ${r.detail}`);
      return results.every((r) => r.ok) ? 0 : 1;
    }

    default:
      console.log(
        'Usage: cutover <check|import|status|enable-alerts|verify|verify-redirect> ... (see docs/cutover.md)',
      );
      return 1;
  }
}

main()
  .then((code) => (process.exitCode = code))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
