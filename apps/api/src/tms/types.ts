import { z } from 'zod';

/**
 * TMS wire format. zod objects drop keys they do not declare, so anything the portal must
 * never hold (carrier pay, carrier identity) is discarded at the boundary, before it can be
 * stored, logged or sent to a browser.
 */
const isoDate = z.string().datetime({ offset: true });

const stop = z.object({
  name: z.string().nullable().optional(),
  city: z.string(),
  state: z.string(),
  postalCode: z.string().nullable().optional(),
  appointmentStart: isoDate.nullable().optional(),
  appointmentEnd: isoDate.nullable().optional(),
  arrivedAt: isoDate.nullable().optional(),
  departedAt: isoDate.nullable().optional(),
});

export const tmsEventSchema = z.object({
  id: z.string(),
  code: z.string(),
  description: z.string(),
  occurredAt: isoDate,
  city: z.string().nullable().optional(),
  state: z.string().nullable().optional(),
});

export const tmsLoadSchema = z.object({
  loadId: z.string().min(1),
  loadNumber: z.string().min(1),
  customerCode: z.string().min(1),
  status: z.string(),
  poNumber: z.string().nullable().optional(),
  bolNumber: z.string().nullable().optional(),
  customerReference: z.string().nullable().optional(),
  origin: stop,
  destination: stop,
  equipmentType: z.string().nullable().optional(),
  weightLbs: z.number().int().nullable().optional(),
  pieces: z.number().int().nullable().optional(),
  eta: isoDate.nullable().optional(),
  lateFlag: z.boolean().optional().default(false),
  lastLocation: z
    .object({ city: z.string(), state: z.string(), at: isoDate })
    .nullable()
    .optional(),
  events: z.array(tmsEventSchema).default([]),
  updatedAt: isoDate,
});

export const tmsLoadPageSchema = z.object({
  data: z.array(tmsLoadSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  totalCount: z.number().int(),
  hasMore: z.boolean(),
});

export const tmsCustomerSchema = z.object({
  code: z.string(),
  name: z.string(),
  active: z.boolean().optional(),
});

export const tmsDocumentSchema = z.object({
  id: z.string(),
  type: z.string(),
  fileName: z.string(),
  contentType: z.string().default('application/pdf'),
  createdAt: isoDate.nullable().optional(),
});

export const tmsDocumentListSchema = z.object({ data: z.array(tmsDocumentSchema) });

export type TmsLoad = z.infer<typeof tmsLoadSchema>;
export type TmsEvent = z.infer<typeof tmsEventSchema>;
export type TmsLoadPage = z.infer<typeof tmsLoadPageSchema>;
export type TmsCustomer = z.infer<typeof tmsCustomerSchema>;
export type TmsDocument = z.infer<typeof tmsDocumentSchema>;

export interface LoadQuery {
  customerCode: string;
  updatedSince?: Date;
  pickupFrom?: Date;
  page?: number;
  pageSize?: number;
}

export interface DocumentContent {
  body: Buffer;
  contentType: string;
}

/** What the portal needs from the TMS. */
export interface TmsApi {
  getCustomer(code: string): Promise<TmsCustomer | null>;
  listLoads(query: LoadQuery): Promise<TmsLoadPage>;
  listDocuments(loadId: string): Promise<TmsDocument[] | null>;
  downloadDocument(loadId: string, documentId: string): Promise<DocumentContent | null>;
}
