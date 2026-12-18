import { type Account, Prisma } from '../generated/prisma/client';
import express, { type RequestHandler, Router } from 'express';
import { z } from 'zod';
import {
  isValidTimeZone,
  normalizeHexColor,
  validateAccentColor,
  validateSlug,
} from '@portal/shared';
import { type AppDeps } from '../app';
import { audit, staffActor } from '../audit';
import { LogoError, MAX_LOGO_BYTES } from '../branding/logo';
import { LOGO_HEADERS, LOGO_TYPES, storeLogo } from '../branding/logo-service';
import { badRequest, conflict, HttpError, notFound } from '../http/errors';

/** "Shipments in the last 30 days" counts loads by pickup date, like the TMS code Check. */
const RECENT_DAYS = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FIELD_LABELS: Record<string, string> = {
  name: 'name',
  accentColor: 'accent color',
  timeZone: 'time zone',
  invoicesEnabled: 'invoice setting',
};

const name = z.string().trim().min(2, 'Enter the customer name.').max(100);
const accentColor = z
  .string()
  .trim()
  .superRefine((v, ctx) => {
    const check = validateAccentColor(v);
    if (!check.ok) ctx.addIssue({ code: 'custom', message: check.reason });
  })
  .transform((v) => normalizeHexColor(v));
const timeZone = z.string().refine(isValidTimeZone, 'Choose a time zone.');

const createSchema = z.object({
  name,
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .superRefine((v, ctx) => {
      const check = validateSlug(v);
      if (!check.ok) ctx.addIssue({ code: 'custom', message: check.reason });
    }),
  accentColor,
  timeZone,
  invoicesEnabled: z.boolean().default(true),
});

const updateSchema = z
  .object({
    name: name.optional(),
    accentColor: accentColor.optional(),
    timeZone: timeZone.optional(),
    invoicesEnabled: z.boolean().optional(),
    slug: z.string().optional(),
  })
  .strict();

export async function findAccount(deps: AppDeps, id: string): Promise<Account> {
  if (!UUID.test(id)) throw notFound();
  const account = await deps.db.account.findUnique({ where: { id } });
  if (!account) throw notFound();
  return account;
}

/** Raw logo upload; a clear message instead of a generic 413 when the file is too big. */
const logoBody: RequestHandler = (req, res, next) => {
  express.raw({ type: () => true, limit: MAX_LOGO_BYTES })(req, res, (err?: unknown) => {
    if ((err as { type?: string } | undefined)?.type === 'entity.too.large') {
      return next(new HttpError(413, 'too_large', 'The logo must be 1 MB or smaller.'));
    }
    next(err);
  });
};

export function adminAccountRoutes(deps: AppDeps): Router {
  const { db, config, tenants } = deps;
  const r = Router();

  async function view(accountId: string) {
    const account = await db.account.findUniqueOrThrow({
      where: { id: accountId },
      include: { tmsCodes: { orderBy: { addedAt: 'asc' } } },
    });
    const since = new Date(Date.now() - RECENT_DAYS * 24 * 3600 * 1000);
    const [users, shipments, recent, lastSignIn] = await Promise.all([
      db.user.groupBy({ by: ['status'], where: { accountId }, _count: { _all: true } }),
      db.shipment.count({ where: { accountId } }),
      db.shipment.count({ where: { accountId, pickupAppointmentStart: { gte: since } } }),
      db.user.aggregate({ where: { accountId }, _max: { lastSignInAt: true } }),
    ]);
    const count = (s: string) => users.find((u) => u.status === s)?._count._all ?? 0;
    return {
      ...summary(account, account.tmsCodes),
      users: {
        active: count('ACTIVE'),
        invited: count('INVITED'),
        deactivated: count('DEACTIVATED'),
      },
      shipments,
      shipmentsLast30Days: recent,
      lastCustomerSignInAt: lastSignIn._max.lastSignInAt,
    };
  }

  function summary(
    a: Account,
    codes: Array<{
      code: string;
      tmsCustomerName: string | null;
      addedAt: Date;
      addedBy: string;
      lastSyncedAt: Date | null;
      lastSyncError: string | null;
      backfillStatus: string;
    }>,
  ) {
    return {
      id: a.id,
      name: a.name,
      slug: a.slug,
      status: a.status,
      accentColor: a.accentColor,
      timeZone: a.timeZone,
      invoicesEnabled: a.invoicesEnabled,
      logoUrl:
        a.logoKey && a.logoUpdatedAt
          ? `/api/accounts/${a.id}/logo?v=${a.logoUpdatedAt.getTime()}`
          : null,
      portalUrl: config.portalOrigin(a.slug),
      createdAt: a.createdAt,
      statusChangedAt: a.statusChangedAt,
      codes: codes.map((c) => ({
        code: c.code,
        tmsCustomerName: c.tmsCustomerName,
        addedAt: c.addedAt,
        addedBy: c.addedBy,
        lastSyncedAt: c.lastSyncedAt,
        lastSyncError: c.lastSyncError,
        backfillStatus: c.backfillStatus,
      })),
    };
  }

  r.get('/api/accounts', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const status =
      req.query.status === 'INACTIVE' || req.query.status === 'ACTIVE'
        ? req.query.status
        : undefined;
    const accounts = await db.account.findMany({
      where: {
        ...(status ? { status } : {}),
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { slug: { contains: q.toLowerCase() } },
                { tmsCodes: { some: { code: { contains: q.toUpperCase() } } } },
              ],
            }
          : {}),
      },
      include: { tmsCodes: { orderBy: { addedAt: 'asc' } } },
      orderBy: { name: 'asc' },
    });
    const ids = accounts.map((a) => a.id);
    const since = new Date(Date.now() - RECENT_DAYS * 24 * 3600 * 1000);
    const [users, signIns, shipments, recent] = await Promise.all([
      db.user.groupBy({
        by: ['accountId', 'status'],
        where: { accountId: { in: ids }, status: { in: ['ACTIVE', 'INVITED'] } },
        _count: { _all: true },
      }),
      db.user.groupBy({
        by: ['accountId'],
        where: { accountId: { in: ids } },
        _max: { lastSignInAt: true },
      }),
      db.shipment.groupBy({
        by: ['accountId'],
        where: { accountId: { in: ids } },
        _count: { _all: true },
      }),
      db.shipment.groupBy({
        by: ['accountId'],
        where: { accountId: { in: ids }, pickupAppointmentStart: { gte: since } },
        _count: { _all: true },
      }),
    ]);
    const userCount = (accountId: string, status: string) =>
      users.find((u) => u.accountId === accountId && u.status === status)?._count._all ?? 0;
    res.json({
      items: accounts.map((a) => ({
        ...summary(a, a.tmsCodes),
        activeUsers: userCount(a.id, 'ACTIVE'),
        invitedUsers: userCount(a.id, 'INVITED'),
        shipments: shipments.find((s) => s.accountId === a.id)?._count._all ?? 0,
        shipmentsLast30Days: recent.find((s) => s.accountId === a.id)?._count._all ?? 0,
        lastCustomerSignInAt: signIns.find((u) => u.accountId === a.id)?._max.lastSignInAt ?? null,
      })),
      recentDays: RECENT_DAYS,
    });
  });

  /** For the create form: is this subdomain usable? */
  r.get('/api/accounts/slug-check', async (req, res) => {
    const slug = String(req.query.slug ?? '')
      .trim()
      .toLowerCase();
    const check = validateSlug(slug);
    if (!check.ok) return void res.json({ slug, available: false, reason: check.reason });
    const taken = await db.account.findUnique({ where: { slug }, select: { id: true } });
    res.json(
      taken
        ? { slug, available: false, reason: 'Another account already uses this subdomain.' }
        : { slug, available: true, portalUrl: config.portalOrigin(slug) },
    );
  });

  r.post('/api/accounts', async (req, res) => {
    const input = createSchema.parse(req.body);
    let account: Account;
    try {
      account = await db.$transaction(async (tx) => {
        const created = await tx.account.create({ data: input });
        await audit(
          tx,
          created.id,
          staffActor(req),
          'account.created',
          `Created the account (${created.slug})`,
          {
            name: created.name,
            slug: created.slug,
            accentColor: created.accentColor,
            timeZone: created.timeZone,
            invoicesEnabled: created.invoicesEnabled,
          },
        );
        return created;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw conflict('Another account already uses this subdomain.');
      }
      throw err;
    }
    tenants.invalidate(account.slug);
    res.status(201).json(await view(account.id));
  });

  r.get('/api/accounts/:id', async (req, res) => {
    const account = await findAccount(deps, req.params.id);
    res.json(await view(account.id));
  });

  r.patch('/api/accounts/:id', async (req, res) => {
    const account = await findAccount(deps, req.params.id);
    const input = updateSchema.parse(req.body);
    if (input.slug !== undefined && input.slug !== account.slug) {
      throw badRequest('The subdomain cannot be changed after the account is created.');
    }
    const { slug: _slug, ...fields } = input;
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const [key, value] of Object.entries(fields)) {
      const before = account[key as keyof Account];
      if (value !== undefined && value !== before) changes[key] = { from: before, to: value };
    }
    if (Object.keys(changes).length > 0) {
      await db.$transaction(async (tx) => {
        await tx.account.update({ where: { id: account.id }, data: fields });
        const what = Object.keys(changes).map((k) => FIELD_LABELS[k] ?? k);
        await audit(
          tx,
          account.id,
          staffActor(req),
          'account.updated',
          `Changed ${what.join(', ')}`,
          {
            changes: changes as Prisma.InputJsonValue,
          },
        );
      });
      tenants.invalidate(account.slug);
    }
    res.json(await view(account.id));
  });

  r.put('/api/accounts/:id/logo', logoBody, async (req, res) => {
    const account = await findAccount(deps, String(req.params.id));
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (body.length === 0) throw badRequest('Choose a PNG, JPG or SVG file.');
    let stored;
    try {
      stored = await storeLogo(deps.storage, account.id, body);
    } catch (err) {
      if (err instanceof LogoError) throw badRequest(err.message);
      throw err;
    }
    await db.$transaction(async (tx) => {
      await tx.account.update({
        where: { id: account.id },
        data: {
          logoKey: stored.key,
          logoContentType: stored.contentType,
          logoUpdatedAt: new Date(),
        },
      });
      await audit(tx, account.id, staffActor(req), 'account.logo_changed', 'Uploaded a new logo', {
        contentType: stored.contentType,
        bytes: body.length,
      });
    });
    tenants.invalidate(account.slug);
    res.json(await view(account.id));
  });

  r.delete('/api/accounts/:id/logo', async (req, res) => {
    const account = await findAccount(deps, req.params.id);
    if (account.logoKey) {
      await db.$transaction(async (tx) => {
        await tx.account.update({
          where: { id: account.id },
          data: { logoKey: null, logoContentType: null, logoUpdatedAt: null },
        });
        await audit(tx, account.id, staffActor(req), 'account.logo_removed', 'Removed the logo');
      });
      tenants.invalidate(account.slug);
    }
    res.json(await view(account.id));
  });

  r.get('/api/accounts/:id/logo', async (req, res) => {
    const account = await findAccount(deps, req.params.id);
    if (!account.logoKey || !account.logoContentType || !LOGO_TYPES.has(account.logoContentType)) {
      throw notFound();
    }
    const logo = await deps.storage.get(account.logoKey);
    if (!logo) throw notFound();
    res.set(LOGO_HEADERS);
    res.set('Cache-Control', 'private, max-age=300');
    res.type(account.logoContentType).send(logo.body);
  });

  async function setStatus(req: express.Request, status: 'ACTIVE' | 'INACTIVE') {
    const account = await findAccount(deps, String(req.params.id));
    if (account.status === status) return account;
    await db.$transaction(async (tx) => {
      await tx.account.update({
        where: { id: account.id },
        data: { status, statusChangedAt: new Date() },
      });
      if (status === 'INACTIVE') {
        // Signed-in customers are signed out at once, not at their next idle timeout.
        await tx.session.deleteMany({ where: { accountId: account.id } });
      }
      await audit(
        tx,
        account.id,
        staffActor(req),
        status === 'INACTIVE' ? 'account.deactivated' : 'account.reactivated',
        status === 'INACTIVE'
          ? 'Deactivated the account: sign-ins and emails stopped'
          : 'Reactivated the account: sign-ins and emails resumed',
      );
    });
    tenants.invalidate(account.slug);
    return account;
  }

  r.post('/api/accounts/:id/deactivate', async (req, res) => {
    const account = await setStatus(req, 'INACTIVE');
    res.json(await view(account.id));
  });

  r.post('/api/accounts/:id/reactivate', async (req, res) => {
    const account = await setStatus(req, 'ACTIVE');
    res.json(await view(account.id));
  });

  r.get('/api/accounts/:id/history', async (req, res) => {
    const account = await findAccount(deps, req.params.id);
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1);
    const pageSize = 50;
    const [items, total] = await Promise.all([
      db.auditEvent.findMany({
        where: { accountId: account.id },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      db.auditEvent.count({ where: { accountId: account.id } }),
    ]);
    res.json({
      items: items.map((e) => ({
        id: e.id,
        at: e.createdAt,
        actorType: e.actorType,
        actorEmail: e.actorEmail,
        action: e.action,
        summary: e.summary,
        details: e.details,
      })),
      total,
      page,
      pageSize,
    });
  });

  return r;
}
