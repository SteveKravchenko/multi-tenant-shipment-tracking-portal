import { type Request, type Response } from 'express';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * The page for any host that is not an active portal. It is byte-for-byte the same for a
 * slug that never existed, a slug that belongs to an inactive account and a malformed host,
 * so it never reveals whether a slug ever existed.
 */
export function renderPortalNotFound(companyName: string, supportPhone: string): string {
  const company = escapeHtml(companyName);
  const phone = escapeHtml(supportPhone);
  const tel = escapeHtml(supportPhone.replace(/[^0-9+]/g, ''));
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Portal not found</title>
<style>
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1f2937; background: #f9fafb; }
  main { max-width: 32rem; margin: 15vh auto 0; padding: 2rem; background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; }
  h1 { font-size: 1.5rem; margin: 0 0 1rem; }
  p { line-height: 1.5; margin: 0 0 .75rem; }
  a { color: #1d4ed8; }
</style>
</head>
<body>
<main>
  <h1>Portal not found</h1>
  <p>We could not find a shipment tracking portal at this address.</p>
  <p>Please check the address, or call ${company} at <a href="tel:${tel}">${phone}</a>.</p>
</main>
</body>
</html>
`;
}

export function sendPortalNotFound(
  req: Request,
  res: Response,
  opts: { companyName: string; supportPhone: string },
): void {
  res.status(404);
  res.set('Cache-Control', 'no-store');
  if (req.path.startsWith('/api/') || req.path === '/api') {
    res.json({ error: 'not_found', message: 'Portal not found.' });
    return;
  }
  res.set(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  );
  res.type('html').send(renderPortalNotFound(opts.companyName, opts.supportPhone));
}
