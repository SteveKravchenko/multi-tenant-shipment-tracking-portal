import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { loadConfig } from './config';
import { prisma } from './db/prisma';
import { SlidingWindowLimiter } from './lib/rate-limiter';
import { createLogger } from './logger';
import { JobLeases } from './sync/lease';
import { DEFAULT_SYNC_OPTIONS, SyncService } from './sync/sync-service';
import { TmsHttpClient } from './tms/client';

/**
 * Background worker: every SYNC_INTERVAL_MINUTES, pull loads for every code mapped to an
 * active account. A database lease guarantees one run at a time, even with several
 * containers (for example during a deploy).
 */
const config = loadConfig();
const logger = createLogger(config.logLevel).child({ component: 'worker' });

const tms = new TmsHttpClient({
  baseUrl: config.tms.baseUrl,
  apiKey: config.tms.apiKey,
  limiter: new SlidingWindowLimiter(config.tms.syncCallsPerMinute),
});
const sync = new SyncService(prisma, tms, logger, {
  ...DEFAULT_SYNC_OPTIONS,
  backfillDays: config.sync.backfillDays,
  backfillPagesPerRun: config.sync.backfillPagesPerRun,
});
const leases = new JobLeases(prisma);
const holder = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
const LEASE = 'tms-sync';

let stopping = false;
let timer: NodeJS.Timeout | undefined;

async function tick(): Promise<void> {
  const leaseMs = config.sync.intervalMs * 2;
  if (!(await leases.acquire(LEASE, holder, leaseMs))) {
    logger.info('another worker holds the sync lease; skipping this run');
    return;
  }
  const renew = setInterval(() => {
    void leases
      .acquire(LEASE, holder, leaseMs)
      .catch((err) => logger.warn({ err }, 'lease renew failed'));
  }, 60_000);
  try {
    tms.calls = 0;
    await sync.runOnce();
  } finally {
    clearInterval(renew);
    await leases.release(LEASE, holder);
  }
}

async function loop(): Promise<void> {
  const started = Date.now();
  try {
    await tick();
  } catch (err) {
    logger.error({ err }, 'worker tick failed');
  }
  if (stopping) return;
  const wait = Math.max(5_000, config.sync.intervalMs - (Date.now() - started));
  timer = setTimeout(() => void loop(), wait);
}

function shutdown(signal: string) {
  logger.info({ signal }, 'worker stopping');
  stopping = true;
  if (timer) clearTimeout(timer);
  void leases
    .release(LEASE, holder)
    .catch(() => undefined)
    .finally(() => void prisma.$disconnect().finally(() => process.exit(0)));
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

logger.info(
  {
    intervalMinutes: config.sync.intervalMs / 60_000,
    callsPerMinute: config.tms.syncCallsPerMinute,
  },
  'worker started',
);
void loop();
