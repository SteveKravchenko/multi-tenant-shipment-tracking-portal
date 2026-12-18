import { type Response, Router } from 'express';
import { z } from 'zod';
import { isValidEmail, normalizeEmail } from '@portal/shared';
import { type AppDeps } from '../app';
import { clearCookieOptions, cookieName } from '../auth/cookies';
import { hashToken, randomToken } from '../auth/tokens';
import { badRequest, notFound } from '../http/errors';
import { limiter } from '../http/rate-limit';
import { codeChallenge, type StaffIdentity, StaffSignInError } from './google';
import { requireStaff, type StaffSessions } from './session';

const STATE_TTL_MS = 10 * 60 * 1000;

/** Only same-site paths: never `//evil.example` or `/\\evil.example`. */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return '/';
  const hasControl = [...value].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f);
  if (value.includes('\\') || hasControl || value.length > 500) return '/';
  return value;
}

/**
 * Staff sign-in on admin.<base>: Google (authorization code + PKCE, state bound to the
 * browser by a cookie, nonce), Workspace domain enforced on the token. A dev-only email
 * sign-in exists for local development and automated tests; configuration refuses it in
 * production.
 */
export function staffAuthRoutes(deps: AppDeps, sessions: StaffSessions): Router {
  const { config, db, logger, google } = deps;
  const r = Router();
  const bindingCookie = cookieName('portal_staff_oauth', config.cookieSecure);
  const redirectUri = `${config.adminOrigin()}/api/auth/google/callback`;
  const signInLimit = limiter(config.rateLimitEnabled, 30, 15);

  async function startSession(res: Response, identity: StaffIdentity) {
    // Match on Google's stable subject; an email that now belongs to a different Google
    // account (re-issued address) is refused rather than inheriting the old staff record.
    const existing = await db.staffUser.findUnique({ where: { email: identity.email } });
    if (existing?.googleSub && identity.sub && existing.googleSub !== identity.sub) {
      throw new StaffSignInError('not_allowed', 'email belongs to a different Google account');
    }
    const staff = await db.staffUser.upsert({
      where: { email: identity.email },
      create: {
        email: identity.email,
        name: identity.name,
        googleSub: identity.sub || null,
        lastSignInAt: new Date(),
      },
      update: {
        name: identity.name ?? undefined,
        googleSub: identity.sub || undefined,
        lastSignInAt: new Date(),
      },
    });
    const token = await sessions.create(staff.id);
    sessions.setCookie(res, token);
    logger.info({ staffUserId: staff.id }, 'staff signed in');
    return staff;
  }

  r.get('/api/auth/options', (_req, res) => {
    res.json({
      google: google !== null,
      devSignIn: config.staff.devSignIn,
      domain: config.staff.domain,
      companyName: config.companyName,
    });
  });

  r.get('/api/auth/google/start', signInLimit, async (req, res) => {
    if (!google) {
      res.redirect(303, '/sign-in?error=not_configured');
      return;
    }
    const binding = randomToken();
    const state = randomToken();
    const nonce = randomToken();
    const verifier = randomToken();
    await db.staffOauthState.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await db.staffOauthState.create({
      data: {
        id: hashToken(state),
        bindingHash: hashToken(binding),
        nonce,
        verifier,
        returnTo: safeReturnTo(req.query.next),
        expiresAt: new Date(Date.now() + STATE_TTL_MS),
      },
    });
    // SameSite=Lax: sent back on Google's top-level redirect to the callback.
    res.cookie(bindingCookie, binding, {
      httpOnly: true,
      secure: config.cookieSecure,
      sameSite: 'lax',
      path: '/',
      maxAge: STATE_TTL_MS,
    });
    res.redirect(
      303,
      google.authorizationUrl({
        state,
        nonce,
        codeChallenge: codeChallenge(verifier),
        redirectUri,
      }),
    );
  });

  r.get('/api/auth/google/callback', signInLimit, async (req, res) => {
    const fail = (reason: string, detail: string) => {
      logger.warn({ reason, detail }, 'staff sign-in refused');
      res.clearCookie(bindingCookie, clearCookieOptions(config.cookieSecure));
      res.redirect(303, `/sign-in?error=${reason}`);
    };
    if (!google) return fail('not_configured', 'Google sign-in is not configured');
    if (typeof req.query.error === 'string') return fail('cancelled', req.query.error);

    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const binding: unknown = req.cookies?.[bindingCookie];
    if (!state || !code || typeof binding !== 'string') {
      return fail('expired', 'missing state, code or browser binding');
    }
    // Single use: the row is deleted whether or not the rest succeeds.
    const saved = await db.staffOauthState
      .delete({ where: { id: hashToken(state) } })
      .catch(() => null);
    if (!saved || saved.expiresAt.getTime() < Date.now()) {
      return fail('expired', 'unknown, used or expired state');
    }
    if (saved.bindingHash !== hashToken(binding)) {
      return fail('expired', 'state was started in another browser');
    }

    try {
      const identity = await google.exchange({
        code,
        codeVerifier: saved.verifier,
        redirectUri,
        nonce: saved.nonce,
      });
      // Defense in depth: the Google client already checked the hd claim.
      if (!identity.email.endsWith(`@${config.staff.domain}`)) {
        throw new StaffSignInError('not_allowed', 'email outside the company domain');
      }
      await startSession(res, identity);
    } catch (err) {
      if (err instanceof StaffSignInError) return fail(err.reason, err.message);
      logger.error({ err }, 'staff sign-in failed');
      return fail('failed', 'unexpected error');
    }
    res.clearCookie(bindingCookie, clearCookieOptions(config.cookieSecure));
    res.redirect(303, saved.returnTo);
  });

  r.post('/api/auth/dev-sign-in', signInLimit, async (req, res) => {
    if (!config.staff.devSignIn) throw notFound();
    const { email: raw } = z.object({ email: z.string().max(254) }).parse(req.body);
    const email = normalizeEmail(raw);
    if (!isValidEmail(email) || !email.endsWith(`@${config.staff.domain}`)) {
      throw badRequest(`Use a ${config.staff.domain} address.`);
    }
    try {
      const staff = await startSession(res, { sub: '', email, name: null });
      res.json({ email: staff.email, name: staff.name });
    } catch (err) {
      if (err instanceof StaffSignInError) throw badRequest(err.message);
      throw err;
    }
  });

  r.post('/api/auth/sign-out', async (req, res) => {
    await sessions.destroy(req);
    sessions.clearCookie(res);
    res.status(204).end();
  });

  r.get('/api/me', requireStaff, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ email: req.staff!.email, name: req.staff!.name });
  });

  return r;
}
