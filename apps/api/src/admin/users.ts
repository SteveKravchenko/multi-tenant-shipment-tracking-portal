import { Router, type Request } from 'express';
import { type AppDeps } from '../app';
import { staffActor } from '../audit';
import { EMAIL_FAILED, sendLinkEmail } from '../users/email';
import {
  deactivateUser,
  inviteSchema,
  inviteUser,
  listUsers,
  reactivateUser,
  resendInvitation,
  sendPasswordReset,
  toView,
  updateUser,
  updateUserSchema,
  type UserActor,
} from '../users/service';
import { findAccount } from './accounts';

/**
 * Staff manage any account's users. Unlike customer admins, staff may demote or deactivate
 * an account's last admin (for example, when that person has left the customer).
 */
export function adminUserRoutes(deps: AppDeps): Router {
  const { db, config } = deps;
  const r = Router();

  const by = (req: Request): UserActor => ({
    actor: staffActor(req),
    selfUserId: null,
    displayName: config.companyName,
  });

  r.get('/api/accounts/:id/users', async (req, res) => {
    const account = await findAccount(deps, String(req.params.id));
    res.json({ items: await listUsers(db, account.id) });
  });

  r.post('/api/accounts/:id/users', async (req, res) => {
    const account = await findAccount(deps, String(req.params.id));
    const input = inviteSchema.parse(req.body);
    const { user, token } = await db.$transaction((tx) =>
      inviteUser(tx, config, account, input, by(req)),
    );
    const emailSent = await sendLinkEmail(deps, req.log, account, {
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

  r.post('/api/accounts/:id/users/:userId/resend-invitation', async (req, res) => {
    const account = await findAccount(deps, String(req.params.id));
    const { user, token } = await db.$transaction((tx) =>
      resendInvitation(tx, config, account, String(req.params.userId), by(req)),
    );
    const emailSent = await sendLinkEmail(deps, req.log, account, {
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

  r.post('/api/accounts/:id/users/:userId/send-password-reset', async (req, res) => {
    const account = await findAccount(deps, String(req.params.id));
    const { user, token, purpose } = await db.$transaction((tx) =>
      sendPasswordReset(tx, config, account, String(req.params.userId), by(req)),
    );
    const emailSent = await sendLinkEmail(deps, req.log, account, {
      to: user.email,
      token,
      purpose,
      invitedBy: by(req).displayName,
    });
    res.json({ user: toView(user), purpose, emailSent });
  });

  r.patch('/api/accounts/:id/users/:userId', async (req, res) => {
    const account = await findAccount(deps, String(req.params.id));
    const input = updateUserSchema.parse(req.body);
    const user = await db.$transaction((tx) =>
      updateUser(tx, account, String(req.params.userId), input, by(req)),
    );
    res.json({ user: toView(user) });
  });

  r.post('/api/accounts/:id/users/:userId/deactivate', async (req, res) => {
    const account = await findAccount(deps, String(req.params.id));
    const user = await db.$transaction((tx) =>
      deactivateUser(tx, account, String(req.params.userId), by(req)),
    );
    res.json({ user: toView(user) });
  });

  r.post('/api/accounts/:id/users/:userId/reactivate', async (req, res) => {
    const account = await findAccount(deps, String(req.params.id));
    const user = await db.$transaction((tx) =>
      reactivateUser(tx, account, String(req.params.userId), by(req)),
    );
    res.json({ user: toView(user) });
  });
  return r;
}
