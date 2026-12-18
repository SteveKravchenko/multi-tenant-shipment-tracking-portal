import { Prisma } from '../generated/prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { normalizeTmsCode, TMS_CODE_PATTERN } from '@portal/shared';
import { type AppDeps } from '../app';
import { audit, staffActor } from '../audit';
import { conflict, HttpError, notFound } from '../http/errors';
import { findAccount } from './accounts';

/** How far back the Check button counts loads. */
export const CHECK_WINDOW_DAYS = 30;

const codeInput = z.object({
  code: z
    .string()
    .transform(normalizeTmsCode)
    .refine(
      (c) => TMS_CODE_PATTERN.test(c),
      'Enter the customer code exactly as it is in the TMS.',
    ),
});

const tmsUnavailable = () =>
  new HttpError(502, 'tms_unavailable', 'The TMS did not answer. Try again in a minute.');

/**
 * TMS customer codes. Each code belongs to at most one account (the database key enforces
 * it). Staff press Check before adding a code: it shows the customer's name in the TMS and
 * how many loads it has, so a typo is caught before any load is shown to the wrong customer.
 */
export function adminCodeRoutes(deps: AppDeps): Router {
  const { db, tms } = deps;
  const r = Router();

  async function lookUp(code: string) {
    try {
      const customer = await tms.getCustomer(code);
      if (!customer) return null;
      const pickupFrom = new Date(Date.now() - CHECK_WINDOW_DAYS * 24 * 3600 * 1000);
      const page = await tms.listLoads({ customerCode: code, pickupFrom, page: 1, pageSize: 1 });
      return { name: customer.name, active: customer.active ?? true, recentLoads: page.totalCount };
    } catch (err) {
      deps.logger.warn({ err, code }, 'TMS check failed');
      throw tmsUnavailable();
    }
  }

  async function mapping(code: string) {
    const [current, history] = await Promise.all([
      db.tmsCode.findUnique({
        where: { code },
        include: { account: { select: { id: true, name: true, slug: true } } },
      }),
      db.tmsCodeAssignment.count({ where: { code } }),
    ]);
    return { current, everMapped: history > 0 };
  }

  r.post('/api/tms-codes/check', async (req, res) => {
    const { code } = codeInput.parse(req.body);
    const [found, { current, everMapped }] = await Promise.all([lookUp(code), mapping(code)]);
    res.json({
      code,
      found: found !== null,
      tmsCustomerName: found?.name ?? null,
      tmsActive: found?.active ?? null,
      recentLoads: found?.recentLoads ?? null,
      windowDays: CHECK_WINDOW_DAYS,
      mappedTo: current ? current.account : null,
      // A code seen before keeps its old loads where they are; only first-time codes load history.
      historyLoad: !everMapped,
    });
  });

  r.post('/api/accounts/:id/codes', async (req, res) => {
    const account = await findAccount(deps, String(req.params.id));
    const { code } = codeInput.parse(req.body);
    const { current, everMapped } = await mapping(code);
    if (current?.accountId === account.id) throw conflict(`${code} is already on this account.`);
    if (current) {
      throw conflict(`${code} belongs to ${current.account.name}. Remove it there first.`);
    }
    const found = await lookUp(code);
    if (!found)
      throw new HttpError(422, 'unknown_code', `The TMS has no customer with code ${code}.`);

    const actor = staffActor(req);
    try {
      await db.$transaction(async (tx) => {
        await tx.tmsCode.create({
          data: {
            code,
            accountId: account.id,
            tmsCustomerName: found.name,
            addedBy: actor.email ?? 'staff',
            backfillStatus: everMapped ? 'NOT_NEEDED' : 'PENDING',
          },
        });
        await tx.tmsCodeAssignment.create({
          data: { code, accountId: account.id, assignedBy: actor.email ?? 'staff' },
        });
        await audit(tx, account.id, actor, 'code.added', `Added TMS code ${code} (${found.name})`, {
          code,
          tmsCustomerName: found.name,
          recentLoads: found.recentLoads,
          historyLoad: !everMapped,
        });
      });
    } catch (err) {
      // Two staff adding the same code at once: the primary key decides.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw conflict(`${code} was just added to another account.`);
      }
      throw err;
    }
    const saved = await db.tmsCode.findUniqueOrThrow({ where: { code } });
    res.status(201).json({
      code: saved.code,
      tmsCustomerName: saved.tmsCustomerName,
      addedAt: saved.addedAt,
      addedBy: saved.addedBy,
      lastSyncedAt: saved.lastSyncedAt,
      lastSyncError: saved.lastSyncError,
      backfillStatus: saved.backfillStatus,
    });
  });

  r.delete('/api/accounts/:id/codes/:code', async (req, res) => {
    const account = await findAccount(deps, String(req.params.id));
    const code = normalizeTmsCode(String(req.params.code));
    const existing = await db.tmsCode.findUnique({ where: { code } });
    if (!existing || existing.accountId !== account.id) throw notFound();
    const actor = staffActor(req);
    await db.$transaction(async (tx) => {
      await tx.tmsCode.delete({ where: { code } });
      await tx.tmsCodeAssignment.updateMany({
        where: { code, accountId: account.id, unassignedAt: null },
        data: { unassignedAt: new Date(), unassignedBy: actor.email ?? 'staff' },
      });
      await audit(
        tx,
        account.id,
        actor,
        'code.removed',
        `Removed TMS code ${code}. Its existing shipments stay on this account; new loads are no longer synced.`,
        { code },
      );
    });
    res.status(204).end();
  });

  return r;
}
