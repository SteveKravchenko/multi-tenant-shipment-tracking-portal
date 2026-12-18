import express, { type Express, type RequestHandler } from 'express';
import { customerName, findLoad, HISTORY_DAYS, loadsFor, rememberCode } from './data';
import { simplePdf } from './pdf';

export interface SandboxOptions {
  apiKey: string;
  /** Calls allowed per rolling minute per API key, like the real TMS (60). */
  callsPerMinute?: number;
  now?: () => number;
}

/**
 * The TMS REST API contract the portal is built against:
 *
 *   GET /v1/customers/:code
 *   GET /v1/loads?customerCode=&updatedSince=&pickupFrom=&page=&pageSize=
 *   GET /v1/loads/:loadId/documents
 *   GET /v1/loads/:loadId/documents/:documentId/content
 *
 * Bearer API key; 429 with Retry-After (seconds) over the per-minute limit.
 */
export function createSandboxApp(opts: SandboxOptions): Express {
  const now = opts.now ?? Date.now;
  const limit = opts.callsPerMinute ?? 60;
  const calls: number[] = [];
  const app = express();
  app.disable('x-powered-by');

  const auth: RequestHandler = (req, res, next) => {
    if (req.headers.authorization !== `Bearer ${opts.apiKey}`) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    next();
  };

  const rateLimit: RequestHandler = (_req, res, next) => {
    const t = Date.now();
    while (calls.length && calls[0]! <= t - 60_000) calls.shift();
    if (calls.length >= limit) {
      const retryAfter = Math.max(1, Math.ceil((calls[0]! + 60_000 - t) / 1000));
      res.set('Retry-After', String(retryAfter)).status(429).json({ error: 'rate_limited' });
      return;
    }
    calls.push(t);
    next();
  };

  app.get('/healthz', (_req, res) => {
    res.json({ ok: true });
  });

  app.use('/v1', auth, rateLimit);

  app.get('/v1/customers/:code', (req, res) => {
    const code = String(req.params.code).toUpperCase();
    const name = customerName(code);
    if (!name) {
      res.status(404).json({ error: 'customer_not_found' });
      return;
    }
    rememberCode(code);
    res.json({ code, name, active: true });
  });

  app.get('/v1/loads', (req, res) => {
    const code = String(req.query.customerCode ?? '').toUpperCase();
    if (!code || !customerName(code)) {
      res.status(404).json({ error: 'customer_not_found' });
      return;
    }
    rememberCode(code);
    const page = Math.max(1, Number(req.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 50) || 50));
    const updatedSince = req.query.updatedSince ? Date.parse(String(req.query.updatedSince)) : NaN;
    const pickupFrom = req.query.pickupFrom ? Date.parse(String(req.query.pickupFrom)) : NaN;
    const t = now();
    const oldest = t - HISTORY_DAYS * 86_400_000;

    const all = loadsFor(code, t)
      .filter((l) => Number.isNaN(updatedSince) || Date.parse(l.updatedAt) >= updatedSince)
      .filter((l) =>
        Number.isNaN(pickupFrom)
          ? true
          : Date.parse(l.origin.appointmentStart) >= Math.max(pickupFrom, oldest),
      )
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.loadId.localeCompare(b.loadId));
    const start = (page - 1) * pageSize;
    const data = all.slice(start, start + pageSize).map(({ documents: _d, ...load }) => load);
    res.json({
      data,
      page,
      pageSize,
      totalCount: all.length,
      hasMore: start + pageSize < all.length,
    });
  });

  app.get('/v1/loads/:loadId/documents', (req, res) => {
    const load = findLoad(String(req.params.loadId), now());
    if (!load) {
      res.status(404).json({ error: 'load_not_found' });
      return;
    }
    res.json({ data: load.documents });
  });

  app.get('/v1/loads/:loadId/documents/:documentId/content', (req, res) => {
    const load = findLoad(String(req.params.loadId), now());
    const doc = load?.documents.find((d) => d.id === req.params.documentId);
    if (!load || !doc) {
      res.status(404).json({ error: 'document_not_found' });
      return;
    }
    const title = {
      BOL: 'Bill of Lading',
      POD: 'Proof of Delivery',
      INVOICE: 'Invoice',
      RATE_CONFIRMATION: 'Carrier Rate Confirmation',
      OTHER: 'Document',
    }[doc.type];
    const lines = [
      `${title} - Load ${load.loadNumber}`,
      `Customer code: ${load.customerCode}`,
      `From: ${load.origin.city}, ${load.origin.state}  To: ${load.destination.city}, ${load.destination.state}`,
      `PO: ${load.poNumber ?? '-'}   BOL: ${load.bolNumber ?? '-'}`,
      ...(doc.type === 'RATE_CONFIRMATION' && load.carrier
        ? [`Carrier: ${load.carrier.name}`, `Carrier pay: USD ${load.carrier.rateUsd}`]
        : []),
      'TMS sandbox document',
    ];
    res
      .type(doc.contentType)
      .set('Content-Disposition', `attachment; filename="${doc.fileName}"`)
      .send(simplePdf(lines));
  });

  return app;
}
