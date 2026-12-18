import { type Request, type RequestHandler, type Response } from 'express';
import { type User } from '../generated/prisma/client';
import { clearCookieOptions, cookieName, sessionCookieOptions } from '../auth/cookies';
import { hashToken, randomToken } from '../auth/tokens';
import { type Config } from '../config';
import { type TenantTx, withTenant } from '../db/tenant';
import { forbidden, unauthorized } from '../http/errors';

const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

/** Customer sessions: random token in a host-only cookie, SHA-256 of it in the database. */
export class CustomerSessions {
  readonly cookie: string;

  constructor(private readonly config: Config) {
    this.cookie = cookieName('portal_session', config.cookieSecure);
  }

  async create(tx: TenantTx, user: Pick<User, 'id' | 'accountId'>, req: Request): Promise<string> {
    const token = randomToken();
    await tx.session.create({
      data: {
        id: hashToken(token),
        userId: user.id,
        accountId: user.accountId,
        expiresAt: new Date(Date.now() + this.config.sessionAbsoluteMs),
        ip: req.ip ?? null,
        userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300) || null,
      },
    });
    return token;
  }

  setCookie(res: Response, token: string): void {
    res.cookie(
      this.cookie,
      token,
      sessionCookieOptions(this.config.cookieSecure, this.config.sessionAbsoluteMs),
    );
  }

  clearCookie(res: Response): void {
    res.clearCookie(this.cookie, clearCookieOptions(this.config.cookieSecure));
  }

  tokenFrom(req: Request): string | null {
    const value: unknown = req.cookies?.[this.cookie];
    return typeof value === 'string' && value.length > 20 && value.length < 100 ? value : null;
  }

  /**
   * Sets `req.customer` when the request carries a valid session for this very account.
   * The lookup runs under row-level security for the host's account, so a session that
   * belongs to any other account is simply not found.
   */
  middleware(): RequestHandler {
    return async (req, res, next) => {
      const token = this.tokenFrom(req);
      const tenant = req.tenant;
      if (!token || !tenant) return next();
      const id = hashToken(token);
      const now = Date.now();

      const session = await withTenant(tenant.id, async (tx) => {
        const s = await tx.session.findUnique({ where: { id }, include: { user: true } });
        if (!s) return null;
        const valid =
          s.accountId === tenant.id &&
          s.user.accountId === tenant.id &&
          s.user.status === 'ACTIVE' &&
          s.expiresAt.getTime() > now &&
          now - s.lastSeenAt.getTime() < this.config.sessionIdleMs;
        if (!valid) {
          await tx.session.delete({ where: { id } });
          return null;
        }
        if (now - s.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
          await tx.session.update({ where: { id }, data: { lastSeenAt: new Date(now) } });
        }
        return s;
      });

      if (!session) {
        this.clearCookie(res);
        return next();
      }
      req.customer = {
        userId: session.user.id,
        accountId: session.accountId,
        email: session.user.email,
        name: session.user.name,
        role: session.user.role,
        sessionId: id,
      };
      next();
    };
  }
}

/** Every customer data route uses this: a signed-in user of the account named by the host. */
export const requireCustomer: RequestHandler = (req, _res, next) => {
  if (!req.customer || !req.tenant || req.customer.accountId !== req.tenant.id) {
    return next(unauthorized());
  }
  next();
};

export const requireCustomerAdmin: RequestHandler = (req, _res, next) => {
  if (!req.customer || !req.tenant || req.customer.accountId !== req.tenant.id) {
    return next(unauthorized());
  }
  if (req.customer.role !== 'CUSTOMER_ADMIN') return next(forbidden());
  next();
};
