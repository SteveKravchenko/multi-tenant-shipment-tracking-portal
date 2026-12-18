import { type Prisma, type PrismaClient } from '../generated/prisma/client';
import { hashToken, randomToken } from '../auth/tokens';

/** Proof-of-delivery links in "delivered" emails. See the DocumentLink model. */
export const POD_DOCUMENT_TYPE = 'POD';

export async function createDocumentLink(
  db: PrismaClient | Prisma.TransactionClient,
  input: { accountId: string; shipmentId: string; documentType: string; expiresAt: Date },
): Promise<string> {
  const token = randomToken();
  await db.documentLink.create({ data: { tokenHash: hashToken(token), ...input } });
  return token;
}

export function documentLinkUrl(portalUrl: string, token: string): string {
  return `${portalUrl}/pod/${token}`;
}
