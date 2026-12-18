import { Prisma, type TmsCode } from '../generated/prisma/client';
import { normalizeTmsCode } from '@portal/shared';
import { type Db } from '../db/prisma';
import { type Logger } from '../logger';
import { mapLoad } from '../tms/load-mapper';
import { type TmsApi, type TmsLoad } from '../tms/types';

export interface SyncOptions {
  pageSize: number;
  /** Re-read this much before the cursor, so updates stamped in the same second are not lost. */
  overlapMs: number;
  /** How far back the very first incremental sync of a code looks (history is the backfill's job). */
  firstSyncLookbackMs: number;
  backfillDays: number;
  backfillPagesPerRun: number;
}

export const DEFAULT_SYNC_OPTIONS: SyncOptions = {
  pageSize: 100,
  overlapMs: 5 * 60_000,
  firstSyncLookbackMs: 24 * 3600_000,
  backfillDays: 90,
  backfillPagesPerRun: 30,
};

export interface SyncSummary {
  runId: string;
  codesSynced: number;
  loadsUpserted: number;
  backfillPages: number;
  errors: Array<{ code: string; message: string }>;
}

type UpsertResult = 'created' | 'updated' | 'skipped';

/**
 * Pulls loads from the TMS for every customer code mapped to an active account.
 *
 * Separation rules:
 *  - A new shipment is stamped with the account its code maps to at that moment.
 *  - An existing shipment keeps its account forever (the database refuses changes too), so
 *    when a code moves to another account only new loads follow it.
 *  - A load is accepted only if the TMS says it belongs to the code that was asked for.
 *  - Codes of inactive accounts are not synced at all.
 */
export class SyncService {
  constructor(
    private readonly db: Db,
    private readonly tms: TmsApi,
    private readonly logger: Logger,
    private readonly opts: SyncOptions = DEFAULT_SYNC_OPTIONS,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async runOnce(kind = 'scheduled'): Promise<SyncSummary> {
    const run = await this.db.syncRun.create({ data: { kind } });
    const summary: SyncSummary = {
      runId: run.id,
      codesSynced: 0,
      loadsUpserted: 0,
      backfillPages: 0,
      errors: [],
    };

    const codes = await this.activeCodes();
    // 1. Recent changes for every code first: this is what customers are watching.
    for (const code of codes) {
      try {
        summary.loadsUpserted += await this.syncIncremental(code);
        summary.codesSynced += 1;
      } catch (err) {
        this.recordError(summary, code.code, err);
        await this.db.tmsCode.updateMany({
          where: { code: code.code, accountId: code.accountId },
          data: { lastSyncError: errorMessage(err).slice(0, 500) },
        });
      }
    }

    // 2. Then 90-day history for newly added codes, within a page budget per run.
    let budget = this.opts.backfillPagesPerRun;
    for (const code of await this.activeCodes()) {
      if (budget <= 0) break;
      if (code.backfillStatus !== 'PENDING' && code.backfillStatus !== 'RUNNING') continue;
      try {
        const pages = await this.backfill(code, budget);
        budget -= pages.pages;
        summary.backfillPages += pages.pages;
        summary.loadsUpserted += pages.loads;
      } catch (err) {
        this.recordError(summary, code.code, err);
        await this.db.tmsCode.updateMany({
          where: { code: code.code, accountId: code.accountId },
          data: { lastSyncError: errorMessage(err).slice(0, 500) },
        });
      }
    }

    await this.db.syncRun.update({
      where: { id: run.id },
      data: {
        finishedAt: this.now(),
        codesSynced: summary.codesSynced,
        loadsUpserted: summary.loadsUpserted,
        apiCalls: 'calls' in this.tms ? Number((this.tms as { calls: number }).calls) : 0,
        errors: summary.errors.length ? summary.errors : Prisma.DbNull,
      },
    });
    this.logger.info(summary, 'tms sync finished');
    return summary;
  }

  /** Codes mapped to active accounts, least recently synced first. */
  private activeCodes(): Promise<TmsCode[]> {
    return this.db.tmsCode.findMany({
      where: { account: { status: 'ACTIVE' } },
      orderBy: [{ lastSyncedAt: { sort: 'asc', nulls: 'first' } }, { code: 'asc' }],
    });
  }

  async syncIncremental(code: TmsCode): Promise<number> {
    const now = this.now();
    const since = code.syncCursor
      ? new Date(code.syncCursor.getTime() - this.opts.overlapMs)
      : new Date(now.getTime() - this.opts.firstSyncLookbackMs);
    let cursor = code.syncCursor ?? since;
    let page = 1;
    let count = 0;
    for (;;) {
      const res = await this.tms.listLoads({
        customerCode: code.code,
        updatedSince: since,
        page,
        pageSize: this.opts.pageSize,
      });
      for (const load of res.data) {
        const result = await this.upsertLoad(load, code);
        if (result !== 'skipped') count += 1;
        const updated = new Date(load.updatedAt);
        if (updated > cursor) cursor = updated;
      }
      if (!res.hasMore || res.data.length === 0) break;
      page += 1;
    }
    await this.db.tmsCode.updateMany({
      where: { code: code.code, accountId: code.accountId },
      data: { syncCursor: cursor, lastSyncedAt: now, lastSyncError: null },
    });
    return count;
  }

  /** Loads the code's last 90 days, resuming where the previous run stopped. */
  async backfill(code: TmsCode, pageBudget: number): Promise<{ pages: number; loads: number }> {
    const now = this.now();
    let from = code.backfillFrom;
    let page = code.backfillNextPage ?? 1;
    if (code.backfillStatus === 'PENDING' || !from) {
      from = new Date(now.getTime() - this.opts.backfillDays * 24 * 3600_000);
      page = 1;
      await this.db.tmsCode.updateMany({
        where: { code: code.code, accountId: code.accountId },
        data: { backfillStatus: 'RUNNING', backfillFrom: from, backfillNextPage: 1 },
      });
    }

    let pages = 0;
    let loads = 0;
    while (pages < pageBudget) {
      const res = await this.tms.listLoads({
        customerCode: code.code,
        pickupFrom: from,
        page,
        pageSize: this.opts.pageSize,
      });
      pages += 1;
      for (const load of res.data) {
        if ((await this.upsertLoad(load, code)) !== 'skipped') loads += 1;
      }
      const done = !res.hasMore || res.data.length === 0;
      page += 1;
      await this.db.tmsCode.updateMany({
        where: { code: code.code, accountId: code.accountId },
        data: done
          ? { backfillStatus: 'DONE', backfillNextPage: null, backfillCompletedAt: this.now() }
          : { backfillNextPage: page },
      });
      if (done) break;
    }
    return { pages, loads };
  }

  async upsertLoad(
    load: TmsLoad,
    code: Pick<TmsCode, 'code' | 'accountId'>,
  ): Promise<UpsertResult> {
    if (normalizeTmsCode(load.customerCode) !== code.code) {
      this.logger.warn(
        { loadId: load.loadId, asked: code.code, got: load.customerCode },
        'TMS returned a load for another customer code; ignored',
      );
      return 'skipped';
    }
    const now = this.now();

    const attempt = () =>
      this.db.$transaction(async (tx) => {
        const existing = await tx.shipment.findUnique({
          where: { tmsLoadId: load.loadId },
          select: {
            id: true,
            accountId: true,
            status: true,
            lateFlaggedAt: true,
            tmsUpdatedAt: true,
          },
        });
        const { fields, events } = mapLoad(load, now, existing?.status);
        if (existing && existing.tmsUpdatedAt > fields.tmsUpdatedAt) return 'skipped' as const;

        const lateFlaggedAt = existing?.lateFlaggedAt ?? (fields.isLate ? now : null);
        let shipmentId: string;
        let accountId: string;
        if (existing) {
          // Never touches account_id: past loads stay with the account they were synced for.
          await tx.shipment.update({
            where: { id: existing.id },
            data: { ...fields, lateFlaggedAt },
          });
          shipmentId = existing.id;
          accountId = existing.accountId;
        } else {
          const created = await tx.shipment.create({
            data: {
              ...fields,
              lateFlaggedAt,
              tmsLoadId: load.loadId,
              tmsCustomerCode: code.code,
              accountId: code.accountId,
            },
            select: { id: true, accountId: true },
          });
          shipmentId = created.id;
          accountId = created.accountId;
        }
        if (events.length) {
          await tx.shipmentEvent.createMany({
            data: events.map((e) => ({ ...e, shipmentId, accountId })),
            skipDuplicates: true,
          });
        }
        return existing ? ('updated' as const) : ('created' as const);
      });

    try {
      return await attempt();
    } catch (err) {
      // Another writer created the same load between our read and insert: retry as update.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return attempt();
      }
      throw err;
    }
  }

  private recordError(summary: SyncSummary, code: string, err: unknown) {
    summary.errors.push({ code, message: errorMessage(err) });
    this.logger.error({ err, code }, 'tms sync failed for code');
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
