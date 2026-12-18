import { type Request, type Response, Router } from 'express';
import { type AppDeps } from '../app';
import { POD_DOCUMENT_TYPE } from '../alerts/document-links';
import { hashToken } from '../auth/tokens';
import { withTenant } from '../db/tenant';
import { escapeHtml } from '../mail/templates';
import { customerMaySee } from './document-policy';

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * GET /pod/:token: the link in a "delivered" email. It downloads that load's proof of
 * delivery without signing in, so outside recipients can use it too. The token only works on
 * the subdomain of the account that owns the load (the lookup runs under that account's
 * row-level security), only for a proof of delivery, and only until it expires.
 * The document itself still comes from the TMS listing and passes the customer document
 * policy, exactly like a signed-in download.
 */
export function customerDocumentLinkRoutes(deps: AppDeps): Router {
  const r = Router();

  function page(req: Request, res: Response, status: number, heading: string, body: string) {
    const t = req.tenant!;
    const color = /^#[0-9a-f]{6}$/i.test(t.accentColor) ? t.accentColor : '#1d4ed8';
    res.status(status);
    res.set('Cache-Control', 'no-store');
    res.set(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    res.type('html').send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(heading)}</title>
<style>
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1f2937; background: #f9fafb; }
  header { background: ${color}; color: #fff; padding: 1rem 1.5rem; font-weight: 600; }
  main { max-width: 32rem; margin: 10vh auto 0; padding: 2rem; background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; }
  h1 { font-size: 1.4rem; margin: 0 0 1rem; }
  p { line-height: 1.5; margin: 0 0 .75rem; }
  a { color: ${color}; }
</style>
</head>
<body>
<header>${escapeHtml(t.name)}</header>
<main>
  <h1>${escapeHtml(heading)}</h1>
  <p>${escapeHtml(body)}</p>
  <p><a href="/">Sign in to the portal</a> to see the shipment and its documents.</p>
</main>
</body>
</html>`);
  }

  r.get('/pod/:token', async (req, res) => {
    const tenant = req.tenant!;
    const token = String(req.params.token);
    const invalid = () =>
      page(
        req,
        res,
        404,
        'Link not valid',
        'This link is not valid. Check that you copied all of it.',
      );
    if (!TOKEN.test(token)) return invalid();

    const link = await withTenant(tenant.id, (tx) =>
      tx.documentLink.findUnique({
        where: { tokenHash: hashToken(token) },
        include: {
          shipment: { select: { id: true, accountId: true, loadNumber: true, tmsLoadId: true } },
        },
      }),
    );
    // Row-level security already hides other accounts' links; the check is kept explicit.
    if (!link || link.accountId !== tenant.id || link.shipment.accountId !== tenant.id) {
      return invalid();
    }
    if (link.expiresAt.getTime() <= Date.now()) {
      return page(
        req,
        res,
        410,
        'Link expired',
        `This proof of delivery link for load ${link.shipment.loadNumber} has expired.`,
      );
    }
    // Links are only ever made for proofs of delivery; anything else is refused outright.
    if (link.documentType !== POD_DOCUMENT_TYPE || !customerMaySee(link.documentType, tenant)) {
      return invalid();
    }

    const unavailable = () =>
      page(
        req,
        res,
        503,
        'Try again in a minute',
        'Documents are temporarily unavailable. Try the link again in a minute.',
      );
    let docs;
    try {
      docs = await deps.tms.listDocuments(link.shipment.tmsLoadId);
    } catch {
      return unavailable();
    }
    const wanted = link.documentType.toUpperCase();
    const doc = (docs ?? []).find(
      (d) => d.type.trim().toUpperCase() === wanted && customerMaySee(d.type, tenant),
    );
    if (!doc) {
      return page(
        req,
        res,
        404,
        'Not available yet',
        `The proof of delivery for load ${link.shipment.loadNumber} is not available yet. Carriers usually send it within a day or two of delivery. Try this link again later.`,
      );
    }
    let content;
    try {
      content = await deps.tms.downloadDocument(link.shipment.tmsLoadId, doc.id);
    } catch {
      return unavailable();
    }
    if (!content) return invalid();

    await withTenant(tenant.id, (tx) =>
      tx.documentLink.update({
        where: { tokenHash: link.tokenHash },
        data: { lastUsedAt: new Date() },
      }),
    );
    req.log.info(
      { shipmentId: link.shipment.id, documentType: doc.type, via: 'emailed link' },
      'document downloaded',
    );
    res.set('Cache-Control', 'private, no-store');
    res.set('Content-Security-Policy', "default-src 'none'; sandbox");
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    res.attachment(doc.fileName.replace(/[^\w.\- ]/g, '_'));
    res.type(content.contentType);
    res.send(content.body);
  });

  return r;
}
