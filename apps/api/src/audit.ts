import { type Prisma } from './generated/prisma/client';
import { type Request } from 'express';

export interface Actor {
  type: 'STAFF' | 'CUSTOMER' | 'SYSTEM';
  email: string | null;
}

export const staffActor = (req: Request): Actor => ({ type: 'STAFF', email: req.staff!.email });
export const customerActor = (req: Request): Actor => ({
  type: 'CUSTOMER',
  email: req.customer!.email,
});
export const SYSTEM: Actor = { type: 'SYSTEM', email: null };

/**
 * Appends to an account's history. The table is append-only in the database (updates and
 * deletes are refused), so the history staff see cannot be rewritten.
 */
export async function audit(
  db: Pick<Prisma.TransactionClient, 'auditEvent'>,
  accountId: string,
  actor: Actor,
  action: string,
  summary: string,
  details?: Prisma.InputJsonValue,
): Promise<void> {
  await db.auditEvent.create({
    data: {
      accountId,
      actorType: actor.type,
      actorEmail: actor.email,
      action,
      summary,
      ...(details !== undefined ? { details } : {}),
    },
  });
}
