/**
 * Which TMS documents a customer user may see. Deny by default: only the types listed here
 * are ever shown or downloaded. Carrier rate confirmations show what we pay the carrier and
 * are never visible to any customer user, on any account.
 */
export function customerMaySee(
  documentType: string,
  account: { invoicesEnabled: boolean },
): boolean {
  switch (documentType.trim().toUpperCase()) {
    case 'BOL':
    case 'POD':
      return true;
    case 'INVOICE':
      return account.invoicesEnabled;
    default:
      return false;
  }
}
