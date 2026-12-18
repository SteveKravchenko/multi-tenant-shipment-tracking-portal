import { type TokenPurpose } from '../generated/prisma/client';
import { type Logger } from 'pino';
import { type AppDeps } from '../app';
import { passwordLinkEmail } from '../auth/password-links';
import { type BrandSource } from '../mail/brand';

/**
 * Sends an invitation or reset link after the change has been committed. A mail failure does
 * not undo the invitation: the person managing users is told, and can resend.
 */
export async function sendLinkEmail(
  deps: Pick<AppDeps, 'config' | 'mailer'>,
  log: Logger,
  account: BrandSource,
  args: { to: string; token: string; purpose: TokenPurpose; invitedBy: string | null },
): Promise<boolean> {
  try {
    await deps.mailer.send(passwordLinkEmail(deps.config, account, args));
    return true;
  } catch (err) {
    log.error({ err, account: account.slug, purpose: args.purpose }, 'could not send link email');
    return false;
  }
}

export const EMAIL_FAILED =
  'The change was saved, but the email could not be sent. Try "Resend invitation" in a few minutes.';
