import { type Prisma, type Shipment, type ShipmentEvent } from '../generated/prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import {
  DOCUMENT_TYPE_LABELS,
  type DocumentType,
  formatDateTimeForCsv,
  SHIPMENT_STATUS_LABELS,
  SHIPMENT_STATUSES,
} from '@portal/shared';
import { type AppDeps } from '../app';
import { withTenant } from '../db/tenant';
import { csvRow } from '../lib/csv';
import { HttpError, notFound } from '../http/errors';
import { customerMaySee } from './document-policy';
import { requireCustomer } from './session';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXPORT_LIMIT = 10_000;

const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(['active', 'delivered', 'late', ...SHIPMENT_STATUSES]).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
type ListQuery = z.infer<typeof listQuery>;

/** The account filter is always first and always present; the rest narrows within it. */
function whereFor(accountId: string, q: ListQuery): Prisma.ShipmentWhereInput {
  const and: Prisma.ShipmentWhereInput[] = [{ accountId }];
  if (q.q) {
    const contains = { contains: q.q, mode: 'insensitive' as const };
    and.push({
      OR: [
        { loadNumber: contains },
        { poNumber: contains },
        { bolNumber: contains },
        { customerReference: contains },
        { originCity: contains },
        { destinationCity: contains },
        { originName: contains },
        { destinationName: contains },
      ],
    });
  }
  if (q.status === 'active') and.push({ status: { notIn: ['DELIVERED', 'CANCELLED'] } });
  else if (q.status === 'delivered') and.push({ status: 'DELIVERED' });
  else if (q.status === 'late') and.push({ isLate: true, status: { not: 'CANCELLED' } });
  else if (q.status) and.push({ status: q.status });
  if (q.from) and.push({ pickupAppointmentStart: { gte: q.from } });
  if (q.to) and.push({ pickupAppointmentStart: { lte: q.to } });
  return { AND: and };
}

const ORDER: Prisma.ShipmentOrderByWithRelationInput[] = [
  { pickupAppointmentStart: { sort: 'desc', nulls: 'last' } },
  { id: 'asc' },
];

/** Explicit allow-list of fields a customer sees. Internal TMS ids and codes stay inside. */
export function shipmentSummary(s: Shipment) {
  return {
    id: s.id,
    loadNumber: s.loadNumber,
    poNumber: s.poNumber,
    bolNumber: s.bolNumber,
    customerReference: s.customerReference,
    status: s.status,
    isLate: s.isLate,
    origin: { name: s.originName, city: s.originCity, state: s.originState },
    destination: { name: s.destinationName, city: s.destinationCity, state: s.destinationState },
    pickupAppointmentStart: s.pickupAppointmentStart,
    deliveryAppointmentStart: s.deliveryAppointmentStart,
    pickedUpAt: s.pickedUpAt,
    deliveredAt: s.deliveredAt,
    eta: s.eta,
  };
}

function shipmentDetail(s: Shipment & { events: ShipmentEvent[] }) {
  return {
    ...shipmentSummary(s),
    origin: {
      name: s.originName,
      city: s.originCity,
      state: s.originState,
      postalCode: s.originPostalCode,
    },
    destination: {
      name: s.destinationName,
      city: s.destinationCity,
      state: s.destinationState,
      postalCode: s.destinationPostalCode,
    },
    pickupAppointmentEnd: s.pickupAppointmentEnd,
    deliveryAppointmentEnd: s.deliveryAppointmentEnd,
    lastLocation: s.lastLocationCity
      ? { city: s.lastLocationCity, state: s.lastLocationState, at: s.lastLocationAt }
      : null,
    equipmentType: s.equipmentType,
    weightLbs: s.weightLbs,
    pieces: s.pieces,
    updatedAt: s.tmsUpdatedAt,
    timeline: s.events.map((e) => ({
      id: e.id,
      status: e.status,
      description: e.description,
      occurredAt: e.occurredAt,
      city: e.city,
      state: e.state,
    })),
  };
}

export function customerShipmentRoutes(deps: AppDeps): Router {
  const r = Router();
  r.use('/api/shipments', requireCustomer);

  r.get('/api/shipments', async (req, res) => {
    const q = listQuery.parse(req.query);
    const accountId = req.customer!.accountId;
    const where = whereFor(accountId, q);
    const [total, rows] = await withTenant(accountId, (tx) =>
      Promise.all([
        tx.shipment.count({ where }),
        tx.shipment.findMany({
          where,
          orderBy: ORDER,
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
      ]),
    );
    res.set('Cache-Control', 'no-store');
    res.json({ items: rows.map(shipmentSummary), total, page: q.page, pageSize: q.pageSize });
  });

  r.get('/api/shipments/export.csv', async (req, res) => {
    const q = listQuery.parse(req.query);
    const accountId = req.customer!.accountId;
    const tz = req.tenant!.timeZone;
    const where = whereFor(accountId, q);
    const t = (d: Date | null) => (d ? formatDateTimeForCsv(d, tz) : '');
    const date = new Date().toISOString().slice(0, 10);

    res.set('Cache-Control', 'no-store');
    res.attachment(`${req.tenant!.slug}-shipments-${date}.csv`);
    res.type('text/csv; charset=utf-8');
    res.write('\uFEFF'); // Excel reads UTF-8 correctly with a BOM.
    res.write(
      csvRow([
        'Load #',
        'PO #',
        'BOL #',
        'Reference',
        'Status',
        'Running late',
        'Origin',
        'Destination',
        'Pickup appointment',
        'Picked up',
        'Delivery appointment',
        'ETA',
        'Delivered',
      ]),
    );

    let cursor: string | undefined;
    let written = 0;
    while (written < EXPORT_LIMIT) {
      const batch = await withTenant(accountId, (tx) =>
        tx.shipment.findMany({
          where,
          orderBy: ORDER,
          take: 500,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        }),
      );
      for (const s of batch) {
        res.write(
          csvRow([
            s.loadNumber,
            s.poNumber,
            s.bolNumber,
            s.customerReference,
            SHIPMENT_STATUS_LABELS[s.status],
            s.isLate && s.status !== 'DELIVERED' ? 'Yes' : '',
            `${s.originCity}, ${s.originState}`,
            `${s.destinationCity}, ${s.destinationState}`,
            t(s.pickupAppointmentStart),
            t(s.pickedUpAt),
            t(s.deliveryAppointmentStart),
            s.status === 'DELIVERED' ? '' : t(s.eta),
            t(s.deliveredAt),
          ]),
        );
      }
      written += batch.length;
      if (batch.length < 500) break;
      cursor = batch[batch.length - 1]!.id;
    }
    res.end();
  });

  /** Loads a shipment of the signed-in account, or 404 (never 403: no existence leaks). */
  async function ownShipment(accountId: string, id: string) {
    if (!UUID.test(id)) throw notFound('Shipment not found.');
    const s = await withTenant(accountId, (tx) =>
      tx.shipment.findFirst({
        where: { id, accountId },
        include: { events: { orderBy: { occurredAt: 'asc' } } },
      }),
    );
    if (!s || s.accountId !== accountId) throw notFound('Shipment not found.');
    return s;
  }

  /**
   * Links bookmarked in the legacy portal (redirected here with their path) carry a load
   * number or TMS load id instead of our id. They resolve within the signed-in account only.
   */
  async function shipmentByReference(accountId: string, ref: string) {
    if (ref.length > 64) throw notFound('Shipment not found.');
    const s = await withTenant(accountId, (tx) =>
      tx.shipment.findFirst({
        where: { accountId, OR: [{ loadNumber: ref }, { tmsLoadId: ref }] },
        orderBy: { firstSyncedAt: 'desc' },
        include: { events: { orderBy: { occurredAt: 'asc' } } },
      }),
    );
    if (!s || s.accountId !== accountId) throw notFound('Shipment not found.');
    return s;
  }

  r.get('/api/shipments/:id', async (req, res) => {
    const ref = String(req.params.id);
    const accountId = req.customer!.accountId;
    // Our ids are UUIDs; a TMS load id may look like one too, so fall back to the reference.
    const s = UUID.test(ref)
      ? await ownShipment(accountId, ref).catch((err: unknown) => {
          if (err instanceof HttpError && err.status === 404) {
            return shipmentByReference(accountId, ref);
          }
          throw err;
        })
      : await shipmentByReference(accountId, ref);
    res.set('Cache-Control', 'no-store');
    res.json(shipmentDetail(s));
  });

  const tmsUnavailable = () =>
    new HttpError(
      503,
      'tms_unavailable',
      'Documents are temporarily unavailable. Try again in a minute.',
    );

  async function visibleDocuments(tmsLoadId: string, invoicesEnabled: boolean) {
    let docs;
    try {
      docs = await deps.tms.listDocuments(tmsLoadId);
    } catch {
      throw tmsUnavailable();
    }
    return (docs ?? []).filter((d) => customerMaySee(d.type, { invoicesEnabled }));
  }

  r.get('/api/shipments/:id/documents', async (req, res) => {
    // Ownership is confirmed in our database before the TMS is asked anything.
    const s = await ownShipment(req.customer!.accountId, String(req.params.id));
    const docs = await visibleDocuments(s.tmsLoadId, req.tenant!.invoicesEnabled);
    res.set('Cache-Control', 'no-store');
    res.json({
      items: docs.map((d) => ({
        id: d.id,
        type: d.type,
        label: DOCUMENT_TYPE_LABELS[d.type as DocumentType] ?? d.type,
        fileName: d.fileName,
      })),
    });
  });

  r.get('/api/shipments/:id/documents/:documentId', async (req, res) => {
    const s = await ownShipment(req.customer!.accountId, String(req.params.id));
    const documentId = String(req.params.documentId);
    // The type comes from the TMS listing, never from the request, so the policy cannot be
    // bypassed by guessing a document id.
    const doc = (await visibleDocuments(s.tmsLoadId, req.tenant!.invoicesEnabled)).find(
      (d) => d.id === documentId,
    );
    if (!doc) throw notFound('Document not found.');
    let content;
    try {
      content = await deps.tms.downloadDocument(s.tmsLoadId, doc.id);
    } catch {
      throw tmsUnavailable();
    }
    if (!content) throw notFound('Document not found.');
    req.log.info(
      { shipmentId: s.id, documentType: doc.type, userId: req.customer!.userId },
      'document downloaded',
    );
    res.set('Cache-Control', 'private, no-store');
    res.set('Content-Security-Policy', "default-src 'none'; sandbox");
    res.set('X-Content-Type-Options', 'nosniff');
    res.attachment(doc.fileName.replace(/[^\w.\- ]/g, '_'));
    res.type(content.contentType);
    res.send(content.body);
  });

  return r;
}
