import { Router, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { normalizeEmail } from '@portal/shared';
import { type AppDeps } from '../app';
import { createPasswordToken, passwordLinkEmail } from '../auth/password-links';
import { hashPassword, passwordProblem, verifyPassword } from '../auth/passwords';
import { hashToken } from '../auth/tokens';
import { withTenant } from '../db/tenant';
import { badRequest, HttpError } from '../http/errors';
import { type CustomerSessions, requireCustomer } from './session';

const WRONG_CREDENTIALS = 'Wrong email or password.';
const LINK_INVALID = 'This link has expired or has already been used. Ask for a new one.';

const credentials = z.object({
  email: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(200),
});

function limiter(enabled: boolean, limit: number, windowMinutes: number): RequestHandler {
  if (!enabled) return (_req, _res, next) => next();
  return rateLimit({
    windowMs: windowMinutes * 60_000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => `${req.ip}|${String(req.headers.host)}`,
    handler: (_req, res) => {
      res.status(429).json({
        error: 'too_many_requests',
        message: 'Too many attempts. Wait a few minutes and try again.',
      });
    },
  });
}

export function customerAuthRoutes(deps: AppDeps, sessions: CustomerSessions): Router {
  const { config } = deps;
  const r = Router();
  const signInLimit = limiter(config.rateLimitEnabled, 20, 15);
  const emailLimit = limiter(config.rateLimitEnabled, 5, 15);

  r.post('/api/auth/sign-in', signInLimit, async (req, res) => {
    const body = credentials.parse(req.body);
    const tenant = req.tenant!;
    const email = normalizeEmail(body.email);

    // Looked up under this host's account only: a user of another account is not found,
    // and gets exactly the same answer as a wrong password.
    const user = await withTenant(tenant.id, (tx) =>
      tx.user.findUnique({ where: { accountId_email: { accountId: tenant.id, email } } }),
    );
    const usable = user && user.accountId === tenant.id && user.status === 'ACTIVE';
    const ok = await verifyPassword(body.password, usable ? user.passwordHash : null);
    if (!usable || !ok) {
      throw new HttpError(401, 'invalid_credentials', WRONG_CREDENTIALS);
    }

    const oldToken = sessions.tokenFrom(req);
    const token = await withTenant(tenant.id, async (tx) => {
      if (oldToken) await tx.session.deleteMany({ where: { id: hashToken(oldToken) } });
      await tx.user.update({ where: { id: user.id }, data: { lastSignInAt: new Date() } });
      return sessions.create(tx, user, req);
    });
    sessions.setCookie(res, token);
    req.log.info({ userId: user.id, accountId: tenant.id }, 'customer signed in');
    res.json({ user: { id: user.id, email: user.email, name: user.name, role: user.role } });
  });

  r.post('/api/auth/sign-out', async (req, res) => {
    const token = sessions.tokenFrom(req);
    if (token) {
      await withTenant(req.tenant!.id, (tx) =>
        tx.session.deleteMany({ where: { id: hashToken(token) } }),
      );
    }
    sessions.clearCookie(res);
    res.status(204).end();
  });

  r.get('/api/auth/me', requireCustomer, (req, res) => {
    const c = req.customer!;
    const t = req.tenant!;
    res.set('Cache-Control', 'no-store');
    res.json({
      user: { id: c.userId, email: c.email, name: c.name, role: c.role },
      account: {
        name: t.name,
        slug: t.slug,
        timeZone: t.timeZone,
        invoicesEnabled: t.invoicesEnabled,
      },
    });
  });

  // Always the same answer, sent before any lookup, so it never reveals who has an account.
  r.post('/api/auth/forgot-password', emailLimit, (req, res) => {
    const { email } = z.object({ email: z.string().trim().min(1).max(254) }).parse(req.body);
    const tenant = req.tenant!;
    const address = normalizeEmail(email);
    deps.tasks.run('password-reset-email', async () => {
      const link = await withTenant(tenant.id, async (tx) => {
        const user = await tx.user.findUnique({
          where: { accountId_email: { accountId: tenant.id, email: address } },
        });
        if (!user || user.status === 'DEACTIVATED') return null;
        // Someone who never accepted their invitation gets a fresh invitation instead.
        const purpose = user.status === 'INVITED' ? ('INVITE' as const) : ('RESET' as const);
        const token = await createPasswordToken(tx, {
          userId: user.id,
          accountId: tenant.id,
          purpose,
          ttlMs: purpose === 'INVITE' ? config.inviteTokenMs : config.resetTokenMs,
        });
        return { token, purpose };
      });
      if (!link) return;
      await deps.mailer.send(passwordLinkEmail(config, tenant, { to: address, ...link }));
    });
    res.status(202).json({
      ok: true,
      message: 'If that email has an account, we sent a link to set a new password.',
    });
  });

  const tokenBody = z.object({ token: z.string().min(20).max(100) });

  /** Lets the set-password page say whose password is being set, or that the link is dead. */
  r.post('/api/auth/password-link', emailLimit, async (req, res) => {
    const { token } = tokenBody.parse(req.body);
    const tenant = req.tenant!;
    const link = await withTenant(tenant.id, (tx) =>
      tx.passwordToken.findUnique({
        where: { tokenHash: hashToken(token) },
        include: { user: true },
      }),
    );
    if (
      !link ||
      link.usedAt ||
      link.expiresAt <= new Date() ||
      link.user.status === 'DEACTIVATED'
    ) {
      throw new HttpError(410, 'link_invalid', LINK_INVALID);
    }
    res.json({ purpose: link.purpose, email: link.user.email });
  });

  /** Sets a password from an emailed link (invitation or reset). Each link works once. */
  r.post('/api/auth/set-password', emailLimit, async (req, res) => {
    const { token, password } = tokenBody.extend({ password: z.string().max(200) }).parse(req.body);
    const problem = passwordProblem(password);
    if (problem) throw badRequest(problem);
    const passwordHash = await hashPassword(password);
    const tenant = req.tenant!;

    const result = await withTenant(tenant.id, async (tx) => {
      const now = new Date();
      const link = await tx.passwordToken.findUnique({
        where: { tokenHash: hashToken(token) },
        include: { user: true },
      });
      if (!link || link.usedAt || link.expiresAt <= now || link.user.status === 'DEACTIVATED') {
        return null;
      }
      // Claim the link atomically: of two simultaneous uses, only one succeeds.
      const claimed = await tx.passwordToken.updateMany({
        where: { id: link.id, usedAt: null },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) return null;

      const user = await tx.user.update({
        where: { id: link.userId },
        data: {
          passwordHash,
          passwordChangedAt: now,
          status: 'ACTIVE',
          activatedAt: link.user.activatedAt ?? now,
          lastSignInAt: now,
        },
      });
      // Sign out everywhere else and retire any other outstanding links.
      await tx.session.deleteMany({ where: { userId: user.id } });
      await tx.passwordToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: now },
      });
      const sessionToken = await sessions.create(tx, user, req);
      return { user, sessionToken };
    });

    if (!result) throw new HttpError(410, 'link_invalid', LINK_INVALID);
    sessions.setCookie(res, result.sessionToken);
    const u = result.user;
    res.json({ user: { id: u.id, email: u.email, name: u.name, role: u.role } });
  });

  return r;
}
