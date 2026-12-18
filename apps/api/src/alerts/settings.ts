import { type AlertEvent, type Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { ALERT_EVENT_LABELS, ALERT_EVENTS, isValidEmail, normalizeEmail } from '@portal/shared';
import { type Actor, audit } from '../audit';
import { badRequest, notFound } from '../http/errors';

type Tx = Prisma.TransactionClient;

export const MAX_EXTERNAL_EMAILS = 20;

export const ALERT_DESCRIPTIONS: Record<AlertEvent, string> = {
  PICKED_UP: 'When the carrier picks up a load.',
  LATE: 'When a load is first flagged as running late.',
  DELIVERED: 'When a load is delivered, with a link to the proof of delivery.',
};

export interface AlertSettingView {
  event: AlertEvent;
  label: string;
  description: string;
  enabled: boolean;
  recipientUserIds: string[];
  externalEmails: string[];
  updatedAt: Date | null;
  updatedBy: string | null;
}

export interface RecipientOption {
  id: string;
  email: string;
  name: string | null;
  status: 'ACTIVE' | 'INVITED' | 'DEACTIVATED';
}

export const updateAlertSchema = z
  .object({
    enabled: z.boolean(),
    recipientUserIds: z.array(z.string().uuid('Choose people from the list.')).max(200),
    externalEmails: z
      .array(
        z
          .string()
          .trim()
          .max(254)
          .refine(isValidEmail, {
            error: (issue) => `${String(issue.input)} is not a valid email address.`,
          })
          .transform(normalizeEmail),
      )
      .max(MAX_EXTERNAL_EMAILS, `Add at most ${MAX_EXTERNAL_EMAILS} outside addresses.`),
  })
  .strict();

export function parseEvent(value: string): AlertEvent {
  const event = value.toUpperCase();
  if (!(ALERT_EVENTS as readonly string[]).includes(event)) throw notFound();
  return event as AlertEvent;
}

/** The three alerts of an account, with defaults (off, nobody) for any never saved. */
export async function alertSettings(tx: Tx, accountId: string): Promise<AlertSettingView[]> {
  const rows = await tx.alertSetting.findMany({ where: { accountId } });
  return ALERT_EVENTS.map((event) => {
    const row = rows.find((r) => r.event === event);
    return {
      event,
      label: ALERT_EVENT_LABELS[event],
      description: ALERT_DESCRIPTIONS[event],
      enabled: row?.enabled ?? false,
      recipientUserIds: row?.recipientUserIds ?? [],
      externalEmails: row?.externalEmails ?? [],
      updatedAt: row?.updatedAt ?? null,
      updatedBy: row?.updatedBy ?? null,
    };
  });
}

/** Who can be picked as a recipient: the account's users. Deactivated users are never emailed. */
export async function recipientOptions(tx: Tx, accountId: string): Promise<RecipientOption[]> {
  return tx.user.findMany({
    where: { accountId },
    select: { id: true, email: true, name: true, status: true },
    orderBy: { email: 'asc' },
  });
}

export async function updateAlertSetting(
  tx: Tx,
  accountId: string,
  event: AlertEvent,
  input: z.infer<typeof updateAlertSchema>,
  actor: Actor,
): Promise<AlertSettingView> {
  const userIds = [...new Set(input.recipientUserIds)];
  const externalEmails = [...new Set(input.externalEmails)];

  // Only this account's users can receive its alerts. A user id from any other account is
  // refused here, before anything is saved.
  const users = await tx.user.findMany({
    where: { accountId, id: { in: userIds } },
    select: { id: true, email: true, status: true },
  });
  if (users.length !== userIds.length) {
    throw badRequest('Some recipients are not users of this account.');
  }
  const deactivated = users.filter((u) => u.status === 'DEACTIVATED');
  if (deactivated.length > 0) {
    throw badRequest(
      `${deactivated.map((u) => u.email).join(', ')} ${deactivated.length === 1 ? 'is' : 'are'} deactivated. Reactivate them or remove them from the list.`,
    );
  }
  if (input.enabled && userIds.length === 0 && externalEmails.length === 0) {
    throw badRequest('Add at least one recipient, or turn this alert off.');
  }

  const before = await tx.alertSetting.findUnique({
    where: { accountId_event: { accountId, event } },
  });
  const wasEnabled = before?.enabled ?? false;
  // Only events after the alert was turned on are emailed (see alerts/dispatcher.ts).
  const enabledAt = !input.enabled
    ? null
    : wasEnabled
      ? (before?.enabledAt ?? new Date())
      : new Date();
  const saved = await tx.alertSetting.upsert({
    where: { accountId_event: { accountId, event } },
    create: {
      accountId,
      event,
      enabled: input.enabled,
      enabledAt,
      recipientUserIds: userIds,
      externalEmails,
      updatedBy: actor.email,
    },
    update: {
      enabled: input.enabled,
      enabledAt,
      recipientUserIds: userIds,
      externalEmails,
      updatedBy: actor.email,
    },
  });

  const label = ALERT_EVENT_LABELS[event];
  const count = userIds.length + externalEmails.length;
  const recipients = `${count} ${count === 1 ? 'recipient' : 'recipients'}`;
  const summary =
    input.enabled && !wasEnabled
      ? `Turned on the ${label} alert (${recipients})`
      : !input.enabled && wasEnabled
        ? `Turned off the ${label} alert`
        : `Changed the ${label} alert recipients (${recipients})`;
  const emails = users.map((u) => u.email);
  await audit(tx, accountId, actor, 'alerts.updated', summary, {
    event,
    enabled: input.enabled,
    users: emails,
    externalEmails,
  });

  return {
    event,
    label,
    description: ALERT_DESCRIPTIONS[event],
    enabled: saved.enabled,
    recipientUserIds: saved.recipientUserIds,
    externalEmails: saved.externalEmails,
    updatedAt: saved.updatedAt,
    updatedBy: saved.updatedBy,
  };
}
