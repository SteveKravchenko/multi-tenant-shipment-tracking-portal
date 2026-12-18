import {
  ALERT_EVENT_LABELS,
  ALERT_EVENTS,
  isValidEmail,
  isValidTimeZone,
  isValidTmsCode,
  normalizeEmail,
  normalizeHexColor,
  normalizeTmsCode,
  validateAccentColor,
  validateSlug,
} from '@portal/shared';
import {
  type AlertEvent,
  type Prisma,
  type PrismaClient,
  type UserStatus,
} from '../generated/prisma/client';
import { MAX_EXTERNAL_EMAILS } from '../alerts/settings';
import { type Actor, audit } from '../audit';
import { type TmsApi } from '../tms/types';
import { BCRYPT_HASH, type LegacyExport } from './legacy-export';

/**
 * Moves the first customer from the legacy single-customer portal into this one:
 *
 *   check   -> import (alerts saved but off) -> wait for the code's history load
 *           -> enable-alerts -> point the old address at the new portal (redirect)
 *
 * Users keep their bcrypt password hashes byte for byte, so they sign in with their
 * current passwords. Nothing here sends email.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export interface PlannedUser {
  email: string;
  name: string | null;
  role: 'CUSTOMER_ADMIN' | 'CUSTOMER_USER';
  status: UserStatus;
  passwordHash: string | null;
  lastSignInAt: Date | null;
}

export interface PlannedAlert {
  event: AlertEvent;
  enabledInLegacy: boolean;
  userEmails: string[];
  externalEmails: string[];
}

export interface CutoverPlan {
  /** Anything listed here stops the import. */
  problems: string[];
  /** Worth reading, but not blocking. */
  notes: string[];
  account: {
    name: string;
    slug: string;
    accentColor: string;
    timeZone: string;
    invoicesEnabled: boolean;
  };
  codes: Array<{ code: string; tmsCustomerName: string | null; loadHistory: boolean }>;
  users: PlannedUser[];
  alerts: PlannedAlert[];
}

export const IMPORT_ACTOR: Actor = { type: 'SYSTEM', email: null };

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/** Validates the export against this database and the TMS. Writes nothing. */
export async function planCutover(db: Db, tms: TmsApi, data: LegacyExport): Promise<CutoverPlan> {
  const problems: string[] = [];
  const notes: string[] = [];

  // Account
  const slug = data.account.slug.trim().toLowerCase();
  const slugCheck = validateSlug(slug);
  if (!slugCheck.ok) problems.push(`Subdomain "${slug}": ${slugCheck.reason}`);
  else if (await db.account.findUnique({ where: { slug } })) {
    problems.push(`Another account already uses the subdomain "${slug}".`);
  }
  let accentColor = data.account.accentColor.trim();
  const color = validateAccentColor(accentColor);
  if (!color.ok) problems.push(`Accent color ${accentColor}: ${color.reason}`);
  else accentColor = normalizeHexColor(accentColor);
  if (!isValidTimeZone(data.account.timeZone)) {
    problems.push(`Unknown time zone "${data.account.timeZone}".`);
  }

  // TMS codes
  const codes: CutoverPlan['codes'] = [];
  const seenCodes = new Set<string>();
  for (const raw of data.account.tmsCodes) {
    const code = normalizeTmsCode(raw);
    if (!isValidTmsCode(code)) {
      problems.push(`"${raw}" is not a valid TMS customer code.`);
      continue;
    }
    if (seenCodes.has(code)) continue;
    seenCodes.add(code);
    const current = await db.tmsCode.findUnique({
      where: { code },
      include: { account: { select: { name: true } } },
    });
    if (current) problems.push(`TMS code ${code} already belongs to ${current.account.name}.`);
    const everMapped = (await db.tmsCodeAssignment.count({ where: { code } })) > 0;
    if (everMapped) {
      notes.push(`TMS code ${code} was mapped before, so its old loads stay where they are.`);
    }
    let tmsCustomerName: string | null = null;
    try {
      const customer = await tms.getCustomer(code);
      if (!customer) problems.push(`The TMS has no customer with code ${code}.`);
      else tmsCustomerName = customer.name;
    } catch (err) {
      problems.push(`Could not reach the TMS to check ${code}: ${(err as Error).message}`);
    }
    codes.push({ code, tmsCustomerName, loadHistory: !everMapped });
  }

  // Users
  const users: PlannedUser[] = [];
  const byEmail = new Map<string, PlannedUser>();
  for (const u of data.users) {
    const email = normalizeEmail(u.email);
    if (!isValidEmail(email)) {
      problems.push(`"${u.email}" is not a valid email address.`);
      continue;
    }
    if (byEmail.has(email)) {
      problems.push(`${email} appears more than once.`);
      continue;
    }
    const hash = u.passwordHash?.trim() || null;
    if (hash && !BCRYPT_HASH.test(hash)) {
      problems.push(`${email}: the password hash is not a bcrypt hash.`);
      continue;
    }
    const status: UserStatus = !u.active ? 'DEACTIVATED' : hash ? 'ACTIVE' : 'INVITED';
    const planned: PlannedUser = {
      email,
      name: u.name?.trim() || null,
      role: u.role === 'admin' ? 'CUSTOMER_ADMIN' : 'CUSTOMER_USER',
      status,
      passwordHash: hash,
      lastSignInAt: u.lastSignInAt ?? null,
    };
    byEmail.set(email, planned);
    users.push(planned);
  }
  const invited = users.filter((u) => u.status === 'INVITED');
  if (invited.length) {
    notes.push(
      `${plural(invited.length, 'user')} never set a password (${invited.map((u) => u.email).join(', ')}). They are imported as invited: send them an invitation from the admin dashboard after the move.`,
    );
  }
  if (!users.some((u) => u.role === 'CUSTOMER_ADMIN' && u.status === 'ACTIVE')) {
    problems.push(
      'No active admin with a password. Mark at least one user as "admin" in the export.',
    );
  }

  // Alerts
  const alerts: PlannedAlert[] = [];
  for (const event of ALERT_EVENTS) {
    const legacy = data.alerts[event];
    const label = ALERT_EVENT_LABELS[event];
    const userEmails: string[] = [];
    const externalEmails: string[] = [];
    for (const raw of legacy?.recipients ?? []) {
      const email = normalizeEmail(raw);
      if (!isValidEmail(email)) {
        problems.push(`${label} alert: "${raw}" is not a valid email address.`);
        continue;
      }
      const user = byEmail.get(email);
      if (user?.status === 'DEACTIVATED') {
        notes.push(`${label} alert: ${email} is deactivated and is left off the list.`);
      } else if (user) {
        if (!userEmails.includes(email)) userEmails.push(email);
      } else if (!externalEmails.includes(email)) {
        externalEmails.push(email);
      }
    }
    if (externalEmails.length > MAX_EXTERNAL_EMAILS) {
      problems.push(
        `${label} alert: ${externalEmails.length} outside addresses; at most ${MAX_EXTERNAL_EMAILS} are allowed.`,
      );
    }
    const enabledInLegacy = Boolean(legacy?.enabled);
    if (enabledInLegacy && userEmails.length + externalEmails.length === 0) {
      problems.push(`${label} alert is on in the legacy portal but has no usable recipients.`);
    }
    alerts.push({ event, enabledInLegacy, userEmails, externalEmails });
  }

  return {
    problems,
    notes,
    account: {
      name: data.account.name,
      slug,
      accentColor,
      timeZone: data.account.timeZone,
      invoicesEnabled: data.account.invoicesEnabled,
    },
    codes,
    users,
    alerts,
  };
}

export class CutoverError extends Error {
  constructor(readonly problems: string[]) {
    super(`The import cannot run:\n  ${problems.join('\n  ')}`);
  }
}

/**
 * Creates the account, its TMS codes, its users (with their existing password hashes) and its
 * alert recipients, in one transaction. Alerts are saved switched off; turn them on with
 * enableAlerts once the code's history load has finished, so loads that were already late
 * or delivered before the move are not emailed again.
 */
export async function importFirstCustomer(
  db: PrismaClient,
  tms: TmsApi,
  data: LegacyExport,
  opts: { dryRun?: boolean } = {},
): Promise<{ accountId: string; plan: CutoverPlan; saved: boolean }> {
  try {
    return await importInTransaction(db, tms, data, opts.dryRun ?? false);
  } catch (err) {
    if (err instanceof RolledBack) return { ...err.result, saved: false };
    throw err;
  }
}

/** Thrown inside the transaction to roll a dry run back after doing all the work. */
class RolledBack extends Error {
  constructor(readonly result: { accountId: string; plan: CutoverPlan }) {
    super('dry run');
  }
}

async function importInTransaction(
  db: PrismaClient,
  tms: TmsApi,
  data: LegacyExport,
  dryRun: boolean,
): Promise<{ accountId: string; plan: CutoverPlan; saved: boolean }> {
  return db.$transaction(
    async (tx) => {
      const plan = await planCutover(tx, tms, data);
      if (plan.problems.length) throw new CutoverError(plan.problems);
      const source = { source: 'legacy portal export', exportedAt: data.exportedAt.toISOString() };

      const account = await tx.account.create({ data: { ...plan.account, status: 'ACTIVE' } });
      await audit(
        tx,
        account.id,
        IMPORT_ACTOR,
        'account.created',
        `Created the account (${account.slug}) from the legacy portal`,
        { ...plan.account, ...source },
      );

      for (const c of plan.codes) {
        await tx.tmsCode.create({
          data: {
            code: c.code,
            accountId: account.id,
            tmsCustomerName: c.tmsCustomerName,
            addedBy: 'cutover',
            backfillStatus: c.loadHistory ? 'PENDING' : 'NOT_NEEDED',
          },
        });
        await tx.tmsCodeAssignment.create({
          data: { code: c.code, accountId: account.id, assignedBy: 'cutover' },
        });
        await audit(
          tx,
          account.id,
          IMPORT_ACTOR,
          'code.added',
          `Added TMS code ${c.code}${c.tmsCustomerName ? ` (${c.tmsCustomerName})` : ''}`,
          { code: c.code, tmsCustomerName: c.tmsCustomerName, historyLoad: c.loadHistory },
        );
      }

      await tx.user.createMany({
        data: plan.users.map((u) => ({ ...u, accountId: account.id })),
      });
      const count = (s: UserStatus) => plan.users.filter((u) => u.status === s).length;
      await audit(
        tx,
        account.id,
        IMPORT_ACTOR,
        'users.imported',
        `Imported ${plural(plan.users.length, 'user')} from the legacy portal (${count('ACTIVE')} active, ${count('INVITED')} without a password, ${count('DEACTIVATED')} deactivated)`,
        {
          admins: plan.users.filter((u) => u.role === 'CUSTOMER_ADMIN').map((u) => u.email),
          ...source,
        },
      );

      const ids = new Map(
        (await tx.user.findMany({ where: { accountId: account.id } })).map((u) => [u.email, u.id]),
      );
      for (const a of plan.alerts) {
        await tx.alertSetting.create({
          data: {
            accountId: account.id,
            event: a.event,
            enabled: false,
            recipientUserIds: a.userEmails.map((e) => ids.get(e)!),
            externalEmails: a.externalEmails,
            updatedBy: 'cutover',
          },
        });
      }
      await audit(
        tx,
        account.id,
        IMPORT_ACTOR,
        'alerts.imported',
        'Imported alert recipients from the legacy portal (alerts stay off until the move)',
        { alerts: plan.alerts.map((a) => ({ ...a })) as unknown as Prisma.InputJsonValue },
      );
      if (dryRun) throw new RolledBack({ accountId: account.id, plan });
      return { accountId: account.id, plan, saved: true };
    },
    { timeout: 60_000 },
  );
}

/** Backfill state of the account's codes; alerts should wait until every code is done. */
export async function cutoverStatus(db: Db, slug: string) {
  const account = await db.account.findUnique({
    where: { slug },
    include: {
      tmsCodes: true,
      alertSettings: true,
      _count: { select: { users: true, shipments: true } },
    },
  });
  if (!account) return null;
  return {
    account: { id: account.id, name: account.name, slug: account.slug, status: account.status },
    users: account._count.users,
    shipments: account._count.shipments,
    codes: account.tmsCodes.map((c) => ({
      code: c.code,
      backfillStatus: c.backfillStatus,
      lastSyncedAt: c.lastSyncedAt,
      lastSyncError: c.lastSyncError,
    })),
    historyLoaded: account.tmsCodes.every(
      (c) => c.backfillStatus === 'DONE' || c.backfillStatus === 'NOT_NEEDED',
    ),
    alerts: account.alertSettings.map((s) => ({ event: s.event, enabled: s.enabled })),
  };
}

/**
 * Turns on the alerts that were on in the legacy portal, from now on: only events after this
 * moment are emailed (see alerts/dispatcher.ts).
 */
export async function enableAlerts(
  db: PrismaClient,
  data: LegacyExport,
  opts: { force?: boolean; now?: Date } = {},
): Promise<string[]> {
  const slug = data.account.slug.trim().toLowerCase();
  const status = await cutoverStatus(db, slug);
  if (!status) throw new CutoverError([`No account with the subdomain "${slug}". Import first.`]);
  if (!status.historyLoaded && !opts.force) {
    throw new CutoverError([
      'The history load of the TMS codes has not finished. Wait for it (see "status"), so loads that are already late are not emailed again, or pass --force.',
    ]);
  }
  const now = opts.now ?? new Date();
  const turnedOn: string[] = [];
  await db.$transaction(async (tx) => {
    for (const event of ALERT_EVENTS) {
      if (!data.alerts[event]?.enabled) continue;
      const setting = await tx.alertSetting.findUnique({
        where: { accountId_event: { accountId: status.account.id, event } },
      });
      if (!setting || setting.enabled) continue;
      await tx.alertSetting.update({
        where: { accountId_event: { accountId: status.account.id, event } },
        data: { enabled: true, enabledAt: now, updatedBy: 'cutover' },
      });
      const n = setting.recipientUserIds.length + setting.externalEmails.length;
      const summary = `Turned on the ${ALERT_EVENT_LABELS[event]} alert (${plural(n, 'recipient')})`;
      await audit(tx, status.account.id, IMPORT_ACTOR, 'alerts.updated', summary, { event });
      turnedOn.push(summary);
    }
  });
  return turnedOn;
}

/** Compares the database with the export; returns every difference found. */
export async function verifyCutover(db: Db, data: LegacyExport): Promise<string[]> {
  const diffs: string[] = [];
  const slug = data.account.slug.trim().toLowerCase();
  const account = await db.account.findUnique({
    where: { slug },
    include: { users: true, tmsCodes: true, alertSettings: true },
  });
  if (!account) return [`No account with the subdomain "${slug}".`];
  if (account.name !== data.account.name) diffs.push(`Account name is "${account.name}".`);
  if (account.status !== 'ACTIVE') diffs.push('The account is not active.');
  if (account.invoicesEnabled !== data.account.invoicesEnabled) {
    diffs.push('The invoice setting differs.');
  }
  for (const raw of data.account.tmsCodes) {
    const code = normalizeTmsCode(raw);
    if (!account.tmsCodes.some((c) => c.code === code)) diffs.push(`TMS code ${code} is missing.`);
  }
  const users = new Map(account.users.map((u) => [u.email, u]));
  for (const u of data.users) {
    const email = normalizeEmail(u.email);
    const row = users.get(email);
    if (!row) {
      diffs.push(`${email} is missing.`);
      continue;
    }
    const role = u.role === 'admin' ? 'CUSTOMER_ADMIN' : 'CUSTOMER_USER';
    if (row.role !== role) diffs.push(`${email} has role ${row.role}.`);
    if ((u.passwordHash?.trim() || null) !== row.passwordHash) {
      diffs.push(`${email}: the password hash differs from the legacy one.`);
    }
    if (u.active && row.status === 'DEACTIVATED') diffs.push(`${email} is deactivated.`);
    if (!u.active && row.status !== 'DEACTIVATED') diffs.push(`${email} should be deactivated.`);
  }
  if (account.users.length !== data.users.length) {
    diffs.push(
      `The account has ${account.users.length} users; the export has ${data.users.length}.`,
    );
  }
  const emailOf = new Map(account.users.map((u) => [u.id, u.email]));
  for (const event of ALERT_EVENTS) {
    const setting = account.alertSettings.find((s) => s.event === event);
    const label = ALERT_EVENT_LABELS[event];
    const wanted = new Set(
      (data.alerts[event]?.recipients ?? [])
        .map(normalizeEmail)
        .filter((e) => users.get(e)?.status !== 'DEACTIVATED'),
    );
    const actual = new Set([
      ...(setting?.recipientUserIds ?? []).map((id) => emailOf.get(id) ?? id),
      ...(setting?.externalEmails ?? []),
    ]);
    const missing = [...wanted].filter((e) => !actual.has(e));
    const extra = [...actual].filter((e) => !wanted.has(e));
    if (missing.length) diffs.push(`${label} alert is missing ${missing.join(', ')}.`);
    if (extra.length) diffs.push(`${label} alert also emails ${extra.join(', ')}.`);
  }
  return diffs;
}
