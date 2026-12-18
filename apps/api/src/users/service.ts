import { type Account, Prisma, type User, type UserRole } from '../generated/prisma/client';
import { z } from 'zod';
import { isValidEmail, normalizeEmail } from '@portal/shared';
import { type Actor, audit } from '../audit';
import { createPasswordToken } from '../auth/password-links';
import { type Config } from '../config';
import { conflict, notFound } from '../http/errors';

type Tx = Prisma.TransactionClient;

/** The account whose users are being changed; only its id and status are needed. */
export type AccountRef = Pick<Account, 'id' | 'status'>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ROLE_LABELS: Record<UserRole, string> = {
  CUSTOMER_ADMIN: 'admin',
  CUSTOMER_USER: 'user',
};

const role = z.enum(['CUSTOMER_ADMIN', 'CUSTOMER_USER']);
const personName = z
  .string()
  .trim()
  .max(100)
  .transform((v) => (v === '' ? null : v));

export const inviteSchema = z.object({
  email: z
    .string()
    .trim()
    .max(254)
    .refine(isValidEmail, 'Enter a valid email address.')
    .transform(normalizeEmail),
  name: personName.optional(),
  role: role.default('CUSTOMER_USER'),
});

export const updateUserSchema = z
  .object({ name: personName.optional(), role: role.optional() })
  .strict();

/**
 * Who is acting, and with which powers. Customer admins manage their own account's team
 * but may not lock the account out of its own Team page; staff can do anything.
 */
export interface UserActor {
  actor: Actor;
  /** The signed-in customer's user id; null for staff. */
  selfUserId: string | null;
  /** Shown in the invitation email ("Dana Reyes invited you"). */
  displayName: string;
}

const LAST_ADMIN =
  'Each account needs at least one active admin. Make someone else an admin first.';

export interface UserView {
  id: string;
  email: string;
  name: string | null;
  role: UserRole;
  status: User['status'];
  invitedAt: Date | null;
  activatedAt: Date | null;
  deactivatedAt: Date | null;
  lastSignInAt: Date | null;
  /** When the user's current invitation link stops working (invited users only). */
  invitationExpiresAt: Date | null;
}

export async function listUsers(tx: Tx, accountId: string): Promise<UserView[]> {
  const users = await tx.user.findMany({
    where: { accountId },
    orderBy: [{ status: 'asc' }, { email: 'asc' }],
    include: {
      passwordTokens: {
        where: { purpose: 'INVITE', usedAt: null },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
  });
  return users.map((u) => toView(u, u.passwordTokens[0]?.expiresAt ?? null));
}

export function toView(u: User, invitationExpiresAt: Date | null = null): UserView {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    status: u.status,
    invitedAt: u.invitedAt,
    activatedAt: u.activatedAt,
    deactivatedAt: u.deactivatedAt,
    lastSignInAt: u.lastSignInAt,
    invitationExpiresAt: u.status === 'INVITED' ? invitationExpiresAt : null,
  };
}

/** A user of this account, or a 404 that looks the same as an id that does not exist. */
export async function findUser(tx: Tx, accountId: string, userId: string): Promise<User> {
  if (!UUID.test(userId)) throw notFound();
  const user = await tx.user.findFirst({ where: { id: userId, accountId } });
  if (!user) throw notFound();
  return user;
}

function requireActiveAccount(account: AccountRef) {
  if (account.status !== 'ACTIVE') {
    throw conflict(
      'This account is deactivated. Reactivate it before sending emails to its users.',
    );
  }
}

/**
 * Active admins other than `userId`. The rows are locked until the transaction ends, so two
 * admins demoting or deactivating each other at the same moment cannot both succeed.
 */
async function otherActiveAdmins(tx: Tx, accountId: string, userId: string): Promise<number> {
  const admins = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id::text AS id FROM users
    WHERE account_id = ${accountId}::uuid AND role = 'CUSTOMER_ADMIN' AND status = 'ACTIVE'
    ORDER BY id
    FOR UPDATE`;
  return admins.filter((a) => a.id !== userId).length;
}

export interface Invitation {
  user: User;
  token: string;
}

/** Creates an invited user and their 72-hour, single-use link. The caller sends the email. */
export async function inviteUser(
  tx: Tx,
  config: Config,
  account: AccountRef,
  input: z.infer<typeof inviteSchema>,
  by: UserActor,
): Promise<Invitation> {
  requireActiveAccount(account);
  const existing = await tx.user.findUnique({
    where: { accountId_email: { accountId: account.id, email: input.email } },
  });
  if (existing) {
    throw conflict(
      existing.status === 'INVITED'
        ? `${existing.email} is already invited. Use "Resend invitation" to send a new link.`
        : existing.status === 'ACTIVE'
          ? `${existing.email} already has access.`
          : `${existing.email} was deactivated. Reactivate them instead.`,
    );
  }
  const now = new Date();
  let user: User;
  try {
    user = await tx.user.create({
      data: {
        accountId: account.id,
        email: input.email,
        name: input.name ?? null,
        role: input.role,
        status: 'INVITED',
        invitedAt: now,
        invitedBy: by.actor.email,
      },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw conflict(`${input.email} is already invited.`);
    }
    throw err;
  }
  const token = await createPasswordToken(tx, {
    userId: user.id,
    accountId: account.id,
    purpose: 'INVITE',
    ttlMs: config.inviteTokenMs,
    createdBy: by.actor.email ?? undefined,
  });
  await audit(
    tx,
    account.id,
    by.actor,
    'user.invited',
    `Invited ${user.email} as ${ROLE_LABELS[user.role]}`,
    { userId: user.id, email: user.email, role: user.role },
  );
  return { user, token };
}

/** A fresh invitation link; the previous one stops working. */
export async function resendInvitation(
  tx: Tx,
  config: Config,
  account: AccountRef,
  userId: string,
  by: UserActor,
): Promise<Invitation> {
  requireActiveAccount(account);
  const user = await findUser(tx, account.id, userId);
  if (user.status !== 'INVITED') {
    throw conflict(
      user.status === 'ACTIVE'
        ? `${user.email} has already set a password.`
        : `${user.email} is deactivated. Reactivate them first.`,
    );
  }
  const token = await createPasswordToken(tx, {
    userId: user.id,
    accountId: account.id,
    purpose: 'INVITE',
    ttlMs: config.inviteTokenMs,
    createdBy: by.actor.email ?? undefined,
  });
  const updated = await tx.user.update({ where: { id: user.id }, data: { invitedAt: new Date() } });
  await audit(
    tx,
    account.id,
    by.actor,
    'user.invite_resent',
    `Resent the invitation to ${user.email}`,
    { userId: user.id, email: user.email },
  );
  return { user: updated, token };
}

/** Staff only: a password reset link for someone who is locked out. */
export async function sendPasswordReset(
  tx: Tx,
  config: Config,
  account: AccountRef,
  userId: string,
  by: UserActor,
): Promise<Invitation & { purpose: 'INVITE' | 'RESET' }> {
  requireActiveAccount(account);
  const user = await findUser(tx, account.id, userId);
  if (user.status === 'DEACTIVATED') {
    throw conflict(`${user.email} is deactivated. Reactivate them first.`);
  }
  if (user.status === 'INVITED') {
    return { ...(await resendInvitation(tx, config, account, userId, by)), purpose: 'INVITE' };
  }
  const token = await createPasswordToken(tx, {
    userId: user.id,
    accountId: account.id,
    purpose: 'RESET',
    ttlMs: config.resetTokenMs,
    createdBy: by.actor.email ?? undefined,
  });
  await audit(
    tx,
    account.id,
    by.actor,
    'user.password_reset_sent',
    `Sent a password reset link to ${user.email}`,
    { userId: user.id, email: user.email },
  );
  return { user, token, purpose: 'RESET' };
}

export async function updateUser(
  tx: Tx,
  account: AccountRef,
  userId: string,
  input: z.infer<typeof updateUserSchema>,
  by: UserActor,
): Promise<User> {
  const user = await findUser(tx, account.id, userId);
  const data: Prisma.UserUpdateInput = {};
  const changes: string[] = [];
  const details: Record<string, { from: unknown; to: unknown }> = {};

  if (input.role !== undefined && input.role !== user.role) {
    if (by.selfUserId === user.id) {
      throw conflict('You cannot change your own role. Ask another admin.');
    }
    if (
      by.selfUserId !== null &&
      user.role === 'CUSTOMER_ADMIN' &&
      user.status === 'ACTIVE' &&
      (await otherActiveAdmins(tx, account.id, user.id)) === 0
    ) {
      throw conflict(LAST_ADMIN);
    }
    data.role = input.role;
    changes.push(`made ${user.email} ${input.role === 'CUSTOMER_ADMIN' ? 'an admin' : 'a user'}`);
    details.role = { from: user.role, to: input.role };
  }
  if (input.name !== undefined && input.name !== user.name) {
    data.name = input.name;
    changes.push(`renamed ${user.email}`);
    details.name = { from: user.name, to: input.name };
  }
  if (changes.length === 0) return user;

  const updated = await tx.user.update({ where: { id: user.id }, data });
  await audit(tx, account.id, by.actor, 'user.updated', capitalize(changes.join(', ')), {
    userId: user.id,
    email: user.email,
    changes: details as Prisma.InputJsonValue,
  });
  return updated;
}

/**
 * Takes access away at once: sessions are deleted and unused links stop working. Deactivating
 * someone who never accepted their invitation cancels it.
 */
export async function deactivateUser(
  tx: Tx,
  account: AccountRef,
  userId: string,
  by: UserActor,
): Promise<User> {
  const user = await findUser(tx, account.id, userId);
  if (user.status === 'DEACTIVATED') return user;
  if (by.selfUserId === user.id) {
    throw conflict('You cannot deactivate yourself. Ask another admin.');
  }
  if (
    by.selfUserId !== null &&
    user.role === 'CUSTOMER_ADMIN' &&
    user.status === 'ACTIVE' &&
    (await otherActiveAdmins(tx, account.id, user.id)) === 0
  ) {
    throw conflict(LAST_ADMIN);
  }
  const now = new Date();
  const updated = await tx.user.update({
    where: { id: user.id },
    data: { status: 'DEACTIVATED', deactivatedAt: now },
  });
  await tx.session.deleteMany({ where: { userId: user.id, accountId: account.id } });
  await tx.passwordToken.updateMany({
    where: { userId: user.id, accountId: account.id, usedAt: null, expiresAt: { gt: now } },
    data: { expiresAt: now },
  });
  await audit(
    tx,
    account.id,
    by.actor,
    'user.deactivated',
    user.status === 'INVITED'
      ? `Cancelled the invitation for ${user.email}`
      : `Deactivated ${user.email}`,
    { userId: user.id, email: user.email, previousStatus: user.status },
  );
  return updated;
}

/**
 * Restores access. Someone who had set a password can sign in with it again; someone who
 * never did goes back to "invited" and needs a new invitation link.
 */
export async function reactivateUser(
  tx: Tx,
  account: AccountRef,
  userId: string,
  by: UserActor,
): Promise<User> {
  const user = await findUser(tx, account.id, userId);
  if (user.status !== 'DEACTIVATED') return user;
  const status = user.passwordHash ? 'ACTIVE' : 'INVITED';
  const updated = await tx.user.update({
    where: { id: user.id },
    data: { status, deactivatedAt: null },
  });
  await audit(tx, account.id, by.actor, 'user.reactivated', `Reactivated ${user.email}`, {
    userId: user.id,
    email: user.email,
    status,
  });
  return updated;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
