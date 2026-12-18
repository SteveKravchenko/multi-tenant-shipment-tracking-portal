import { type Request, type RequestHandler, type Response } from 'express';
import { clearCookieOptions, cookieName, sessionCookieOptions } from '../auth/cookies';
import { hashToken, randomToken } from '../auth/tokens';
import { type Config } from '../config';
import { type Db } from '../db/prisma';
import { unauthorized } from '../http/errors';

const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Staff sessions on admin.<base>. A different cookie name from customer sessions, host-only
 * like them, so neither kind of session is ever presented to the other kind of host.
 */
export class StaffSessions {
  readonly cookie: string;

  constructor(
    private readonly db: Db,
    private readonly config: Config,
  ) {
    this.cookie = cookieName('portal_staff', config.cookieSecure);
  }

  async create(staffUserId: string): Promise<string> {
    const token = randomToken();
    await this.db.staffSession.create({
      data: {
        id: hashToken(token),
        staffUserId,
        expiresAt: new Date(Date.now() + this.config.staff.sessionMs),
      },
    });
    return token;
  }

  setCookie(res: Response, token: string): void {
    res.cookie(
      this.cookie,
      token,
      sessionCookieOptions(this.config.cookieSecure, this.config.staff.sessionMs),
    );
  }

  clearCookie(res: Response): void {
    res.clearCookie(this.cookie, clearCookieOptions(this.config.cookieSecure));
  }

  tokenFrom(req: Request): string | null {
    const value: unknown = req.cookies?.[this.cookie];
    return typeof value === 'string' && value.length > 20 && value.length < 100 ? value : null;
  }

  async destroy(req: Request): Promise<void> {
    const token = this.tokenFrom(req);
    if (token) await this.db.staffSession.deleteMany({ where: { id: hashToken(token) } });
  }

  middleware(): RequestHandler {
    return async (req, res, next) => {
      const token = this.tokenFrom(req);
      if (!token) return next();
      const id = hashToken(token);
      const now = Date.now();
      const s = await this.db.staffSession.findUnique({
        where: { id },
        include: { staffUser: true },
      });
      const valid =
        s &&
        s.expiresAt.getTime() > now &&
        now - s.lastSeenAt.getTime() < this.config.staff.idleMs &&
        s.staffUser.email.endsWith(`@${this.config.staff.domain}`);
      if (!s || !valid) {
        if (s) await this.db.staffSession.delete({ where: { id } }).catch(() => undefined);
        this.clearCookie(res);
        return next();
      }
      if (now - s.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
        await this.db.staffSession.update({ where: { id }, data: { lastSeenAt: new Date(now) } });
      }
      req.staff = {
        staffUserId: s.staffUser.id,
        email: s.staffUser.email,
        name: s.staffUser.name,
        sessionId: id,
      };
      next();
    };
  }
}

export const requireStaff: RequestHandler = (req, _res, next) => {
  if (!req.staff) return next(unauthorized());
  next();
};
