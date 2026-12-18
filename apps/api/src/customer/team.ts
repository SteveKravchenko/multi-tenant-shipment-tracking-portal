import { type Request, Router } from 'express';
import { type AppDeps } from '../app';
import { customerActor } from '../audit';
import { type TenantTx, withTenant } from '../db/tenant';
import { limiter } from '../http/rate-limit';
import { EMAIL_FAILED, sendLinkEmail } from '../users/email';
import {
  type AccountRef,
  deactivateUser,
  inviteSchema,
  inviteUser,
  listUsers,
  reactivateUser,
  resendInvitation,
  toView,
  updateUser,
  updateUserSchema,
  type UserActor,
} from '../users/service';
import { requireCustomerAdmin } from './session';

/**
 * The customer admin's Team page: invite people, resend invitations, change roles and
 * deactivate or reactivate users, for this account only. Every query runs under row-level
 * security for the host's account, and every route needs an admin of that account.
 */
export function customerTeamRoutes(deps: AppDeps): Router {
  const { config } = deps;
  const r = Router();
  const emailLimit = limiter(config.rateLimitEnabled, 30, 15);

  r.use('/api/team', requireCustomerAdmin);

  const by = (req: Request): UserActor => ({
    actor: customerActor(req),
    selfUserId: req.customer!.userId,
    displayName: req.customer!.name ?? req.customer!.email,
  });

  /** Runs `fn` for this host's account, with its current status read in the same transaction. */
  const inAccount = <T>(req: Request, fn: (tx: TenantTx, account: AccountRef) => Promise<T>) =>
    withTenant(req.tenant!.id, async (tx) => {
      const account = await tx.account.findUniqueOrThrow({
        where: { id: req.tenant!.id },
        select: { id: true, status: true },
      });
      return fn(tx, account);
    });

  r.get('/api/team', async (req, res) => {
    const items = await withTenant(req.tenant!.id, (tx) => listUsers(tx, req.tenant!.id));
    res.set('Cache-Control', 'no-store');
    res.json({ items, selfUserId: req.customer!.userId });
  });

  r.post('/api/team', emailLimit, async (req, res) => {
    const input = inviteSchema.parse(req.body);
    const { user, token } = await inAccount(req, (tx, account) =>
      inviteUser(tx, config, account, input, by(req)),
    );
    const emailSent = await sendLinkEmail(deps, req.log, req.tenant!, {
      to: user.email,
      token,
      purpose: 'INVITE',
      invitedBy: by(req).displayName,
    });
    res.status(201).json({
      user: toView(user, new Date(Date.now() + config.inviteTokenMs)),
      emailSent,
      ...(emailSent ? {} : { message: EMAIL_FAILED }),
    });
  });

  r.post('/api/team/:userId/resend-invitation', emailLimit, async (req, res) => {
    const { user, token } = await inAccount(req, (tx, account) =>
      resendInvitation(tx, config, account, String(req.params.userId), by(req)),
    );
    const emailSent = await sendLinkEmail(deps, req.log, req.tenant!, {
      to: user.email,
      token,
      purpose: 'INVITE',
      invitedBy: by(req).displayName,
    });
    res.json({
      user: toView(user, new Date(Date.now() + config.inviteTokenMs)),
      emailSent,
      ...(emailSent ? {} : { message: EMAIL_FAILED }),
    });
  });

  r.patch('/api/team/:userId', async (req, res) => {
    const input = updateUserSchema.parse(req.body);
    const user = await inAccount(req, (tx, account) =>
      updateUser(tx, account, String(req.params.userId), input, by(req)),
    );
    res.json({ user: toView(user) });
  });

  r.post('/api/team/:userId/deactivate', async (req, res) => {
    const user = await inAccount(req, (tx, account) =>
      deactivateUser(tx, account, String(req.params.userId), by(req)),
    );
    res.json({ user: toView(user) });
  });

  r.post('/api/team/:userId/reactivate', async (req, res) => {
    const user = await inAccount(req, (tx, account) =>
      reactivateUser(tx, account, String(req.params.userId), by(req)),
    );
    res.json({ user: toView(user) });
  });

  return r;
}
