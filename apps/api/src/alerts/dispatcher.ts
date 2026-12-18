import {
  type Account,
  type AlertDelivery,
  type AlertEvent,
  type AlertSetting,
  type Prisma,
  type PrismaClient,
  type Shipment,
} from '../generated/prisma/client';
import { normalizeEmail } from '@portal/shared';
import { type Logger } from 'pino';
import { type Config } from '../config';
import { emailBrandFor } from '../mail/brand';
import { type Mailer } from '../mail/mailer';
import { createDocumentLink, documentLinkUrl, POD_DOCUMENT_TYPE } from './document-links';
import { alertEmail, type AlertRecipient } from './emails';

/** Sends that fail are retried on the next runs, then given up. */
export const MAX_ATTEMPTS = 3;
/** New events claimed per account and alert in one run; the rest wait for the next run. */
const CLAIM_BATCH = 200;
/** Deliveries processed in one run. */
const SEND_BATCH = 500;
/** Expired proof-of-delivery links are deleted this long after they expire. */
const LINK_RETENTION_MS = 7 * 24 * 3600 * 1000;

export interface DispatchResult {
  claimed: number;
  sent: number;
  skipped: number;
  failed: number;
  pending: number;
}

type DeliveryWithContext = AlertDelivery & { shipment: Shipment; account: Account };

/** Which loads have had an event since `since` and have no delivery record for it yet. */
function eventWhere(event: AlertEvent, accountId: string, since: Date): Prisma.ShipmentWhereInput {
  const notYet = { alertDeliveries: { none: { event } } };
  switch (event) {
    case 'PICKED_UP':
      return { accountId, pickedUpAt: { gte: since }, ...notYet };
    case 'LATE':
      // lateFlaggedAt is when our sync first saw the load late (see sync-service.ts).
      return {
        accountId,
        isLate: true,
        lateFlaggedAt: { gte: since },
        deliveredAt: null,
        status: { notIn: ['DELIVERED', 'CANCELLED'] },
        ...notYet,
      };
    case 'DELIVERED':
      return { accountId, deliveredAt: { gte: since }, ...notYet };
  }
}

function latest(...dates: Array<Date | null | undefined>): Date {
  return new Date(Math.max(...dates.filter((d): d is Date => d instanceof Date).map(Number)));
}

/**
 * Emails picked up / running late / delivered alerts after each sync.
 *
 * - Each event is emailed once per load: claiming an event inserts its AlertDelivery row,
 *   which is unique per (load, event), and a retry never emails an address already listed on
 *   the row.
 * - Only active accounts, only alerts that are on, and only events newer than the lookback
 *   window, the time the alert was turned on and the time the account was last reactivated.
 *   A first-time backfill of 90 days of loads therefore sends nothing old.
 * - Recipients are the account's own users picked on the alert (deactivated users are left
 *   out) and its outside addresses. Nothing else is ever added, so an email can only reach
 *   people the account chose.
 * - Each recipient gets their own email, branded with the account's logo and color and
 *   linking only to the account's subdomain.
 */
export class AlertDispatcher {
  constructor(
    private readonly db: PrismaClient,
    private readonly mailer: Mailer,
    private readonly config: Config,
    private readonly log: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async runOnce(): Promise<DispatchResult> {
    const now = this.now();
    const result: DispatchResult = { claimed: 0, sent: 0, skipped: 0, failed: 0, pending: 0 };
    result.claimed = await this.claimNewEvents(now);

    const due = await this.db.alertDelivery.findMany({
      where: { status: 'PENDING' },
      orderBy: { createdAt: 'asc' },
      take: SEND_BATCH,
      include: { shipment: true, account: true },
    });
    for (const delivery of due) {
      const outcome = await this.process(delivery, now);
      if (outcome === 'SENT') result.sent++;
      else if (outcome === 'SKIPPED') result.skipped++;
      else if (outcome === 'FAILED') result.failed++;
      else result.pending++;
    }

    await this.db.documentLink.deleteMany({
      where: { expiresAt: { lt: new Date(now.getTime() - LINK_RETENTION_MS) } },
    });
    if (result.claimed || due.length) this.log.info(result, 'alert emails processed');
    return result;
  }

  private async claimNewEvents(now: Date): Promise<number> {
    const settings = await this.db.alertSetting.findMany({
      where: { enabled: true, account: { status: 'ACTIVE' } },
      include: { account: { select: { status: true, statusChangedAt: true } } },
    });
    let claimed = 0;
    for (const setting of settings) {
      const since = latest(
        new Date(now.getTime() - this.config.alerts.lookbackMs),
        setting.enabledAt,
        setting.account.statusChangedAt,
      );
      const loads = await this.db.shipment.findMany({
        where: eventWhere(setting.event, setting.accountId, since),
        select: { id: true },
        orderBy: { updatedAt: 'asc' },
        take: CLAIM_BATCH,
      });
      if (loads.length === 0) continue;
      const created = await this.db.alertDelivery.createMany({
        data: loads.map((s) => ({
          accountId: setting.accountId,
          shipmentId: s.id,
          event: setting.event,
          status: 'PENDING' as const,
        })),
        skipDuplicates: true,
      });
      claimed += created.count;
    }
    return claimed;
  }

  private async finish(
    delivery: AlertDelivery,
    status: 'SENT' | 'SKIPPED' | 'FAILED',
    detail: string | null,
    extra: Prisma.AlertDeliveryUpdateInput = {},
  ) {
    await this.db.alertDelivery.update({
      where: { id: delivery.id },
      data: { status, detail, ...extra },
    });
    return status;
  }

  private async recipients(setting: AlertSetting): Promise<AlertRecipient[]> {
    const users = await this.db.user.findMany({
      where: {
        accountId: setting.accountId,
        id: { in: setting.recipientUserIds },
        status: { in: ['ACTIVE', 'INVITED'] },
      },
      select: { email: true },
    });
    const seen = new Set<string>();
    const list: AlertRecipient[] = [];
    for (const r of [
      ...users.map((u) => ({ email: u.email, isUser: true })),
      ...setting.externalEmails.map((email) => ({ email, isUser: false })),
    ]) {
      const key = normalizeEmail(r.email);
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({ email: key, isUser: r.isUser });
    }
    return list;
  }

  private async process(
    delivery: DeliveryWithContext,
    now: Date,
  ): Promise<'SENT' | 'SKIPPED' | 'FAILED' | 'PENDING'> {
    const { account, shipment, event } = delivery;
    const log = this.log.child({ deliveryId: delivery.id, account: account.slug, event });

    // Checked again at send time: deactivation or turning an alert off stops pending emails.
    if (account.status !== 'ACTIVE') {
      return this.finish(delivery, 'SKIPPED', 'Account is deactivated.');
    }
    const setting = await this.db.alertSetting.findUnique({
      where: { accountId_event: { accountId: account.id, event } },
    });
    if (!setting?.enabled) return this.finish(delivery, 'SKIPPED', 'Alert is turned off.');
    if (event === 'PICKED_UP' && shipment.deliveredAt) {
      return this.finish(delivery, 'SKIPPED', 'Load was already delivered.');
    }
    if (event === 'LATE' && (shipment.deliveredAt || !shipment.isLate)) {
      return this.finish(delivery, 'SKIPPED', 'Load is no longer running late.');
    }
    if (now.getTime() - delivery.createdAt.getTime() > this.config.alerts.lookbackMs) {
      return this.finish(delivery, 'FAILED', 'Gave up: the email could not be sent in time.');
    }

    const all = await this.recipients(setting);
    if (all.length === 0) return this.finish(delivery, 'SKIPPED', 'No active recipients.');
    const done = new Set(delivery.recipients);
    const todo = all.filter((r) => !done.has(r.email));

    const brand = emailBrandFor(account, this.config);
    let pod: { url: string; days: number } | undefined;
    if (event === 'DELIVERED' && todo.length > 0) {
      const token = await createDocumentLink(this.db, {
        accountId: account.id,
        shipmentId: shipment.id,
        documentType: POD_DOCUMENT_TYPE,
        expiresAt: new Date(now.getTime() + this.config.alerts.podLinkMs),
      });
      pod = {
        url: documentLinkUrl(brand.portalUrl, token),
        days: Math.round(this.config.alerts.podLinkMs / (24 * 3600 * 1000)),
      };
    }

    const errors: string[] = [];
    for (const recipient of todo) {
      const message = alertEmail({
        event,
        shipment,
        brand,
        accountSlug: account.slug,
        timeZone: account.timeZone,
        recipient,
        pod,
      });
      try {
        await this.mailer.send(message);
        // Recorded one by one, so a crash or retry never emails the same address twice.
        await this.db.alertDelivery.update({
          where: { id: delivery.id },
          data: { recipients: { push: recipient.email } },
        });
      } catch (err) {
        log.warn({ err, attempt: delivery.attempts + 1 }, 'alert email failed');
        errors.push(`${recipient.email}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const attempts = delivery.attempts + 1;
    if (errors.length === 0) {
      return this.finish(delivery, 'SENT', null, { attempts, sentAt: now });
    }
    const detail = `Could not send to ${errors.join('; ')}`.slice(0, 1000);
    if (attempts >= MAX_ATTEMPTS) {
      log.error({ detail }, 'alert email given up');
      return this.finish(delivery, 'FAILED', detail, { attempts });
    }
    await this.db.alertDelivery.update({
      where: { id: delivery.id },
      data: { attempts, detail },
    });
    return 'PENDING';
  }
}
