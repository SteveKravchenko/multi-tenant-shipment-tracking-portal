import { type Prisma, type TokenPurpose } from '../generated/prisma/client';
import { type Config } from '../config';
import { emailBrandFor, type BrandSource } from '../mail/brand';
import { type EmailMessage } from '../mail/mailer';
import { renderEmail } from '../mail/templates';
import { hashToken, randomToken } from './tokens';

type DbLike = Prisma.TransactionClient;

/**
 * Creates a single-use link token. Earlier unused links of the same kind stop working, so a
 * resent invitation or a second reset request replaces the previous link.
 */
export async function createPasswordToken(
  db: DbLike,
  args: {
    userId: string;
    accountId: string;
    purpose: TokenPurpose;
    ttlMs: number;
    createdBy?: string;
  },
): Promise<string> {
  const now = new Date();
  await db.passwordToken.updateMany({
    where: { userId: args.userId, purpose: args.purpose, usedAt: null, expiresAt: { gt: now } },
    data: { expiresAt: now },
  });
  const token = randomToken();
  await db.passwordToken.create({
    data: {
      tokenHash: hashToken(token),
      userId: args.userId,
      accountId: args.accountId,
      purpose: args.purpose,
      expiresAt: new Date(now.getTime() + args.ttlMs),
      createdBy: args.createdBy ?? null,
    },
  });
  return token;
}

/**
 * The password email. Invitations reuse it: the invited person sets a password through the
 * same page a password reset uses. The token is in the URL fragment, so it never reaches
 * server logs or Referer headers.
 */
export function passwordLinkEmail(
  config: Config,
  account: BrandSource,
  args: { to: string; token: string; purpose: TokenPurpose; invitedBy?: string | null },
): EmailMessage {
  const brand = emailBrandFor(account, config);
  const url = `${brand.portalUrl}/set-password#token=${encodeURIComponent(args.token)}`;
  const isInvite = args.purpose === 'INVITE';
  const hours = Math.round((isInvite ? config.inviteTokenMs : config.resetTokenMs) / 3600_000);
  const { html, text } = renderEmail(brand, {
    heading: isInvite
      ? `You're invited to ${account.name} shipment tracking`
      : 'Reset your password',
    paragraphs: isInvite
      ? [
          `${args.invitedBy ? `${args.invitedBy} invited you` : 'You have been invited'} to track ${account.name} shipments online.`,
          'Choose a password to finish setting up your account.',
        ]
      : [
          `We received a request to reset the password for ${args.to}.`,
          'If you did not ask for this, you can ignore this email. Your password stays the same.',
        ],
    button: { label: isInvite ? 'Set your password' : 'Reset password', url },
    footerNote: `This link works once and expires in ${hours} hours.`,
  });
  return {
    to: [args.to],
    subject: isInvite
      ? `Your ${account.name} shipment tracking account`
      : `Reset your ${account.name} tracking password`,
    html,
    text,
    fromName: `${account.name} shipment tracking`,
    tags: { kind: isInvite ? 'invite' : 'reset', account: account.slug },
  };
}
