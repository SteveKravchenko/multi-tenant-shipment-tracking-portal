import {
  type LoadQuery,
  type TmsApi,
  type TmsCustomer,
  type TmsDocument,
  type TmsLoad,
  type TmsLoadPage,
} from '../src/tms/types';

let seq = 0;

/** A TMS load with sensible defaults; times are relative to `at`. */
export function tmsLoad(
  customerCode: string,
  overrides: Partial<TmsLoad> & { at?: Date } = {},
): TmsLoad {
  seq += 1;
  const at = overrides.at ?? new Date();
  const h = (n: number) => new Date(at.getTime() + n * 3600_000).toISOString();
  const { at: _at, ...rest } = overrides;
  return {
    loadId: `FAKE-${Date.now().toString(36)}-${seq}`,
    loadNumber: `BF${String(100000 + seq)}`,
    customerCode,
    status: 'DISPATCHED',
    poNumber: `PO-${seq}`,
    bolNumber: `BOL-${seq}`,
    customerReference: null,
    origin: {
      name: 'Origin DC',
      city: 'Columbus',
      state: 'OH',
      postalCode: '43215',
      appointmentStart: h(2),
      appointmentEnd: h(4),
      arrivedAt: null,
      departedAt: null,
    },
    destination: {
      name: 'Receiver',
      city: 'Chicago',
      state: 'IL',
      postalCode: '60607',
      appointmentStart: h(20),
      appointmentEnd: h(22),
      arrivedAt: null,
      departedAt: null,
    },
    equipmentType: 'Dry van 53ft',
    weightLbs: 30000,
    pieces: 20,
    eta: h(21),
    lateFlag: false,
    lastLocation: null,
    events: [
      { id: `E${seq}-1`, code: 'COVERED', description: 'Carrier assigned', occurredAt: h(-30) },
      { id: `E${seq}-2`, code: 'DISPATCHED', description: 'Truck dispatched', occurredAt: h(-1) },
    ],
    updatedAt: h(-1),
    ...rest,
  };
}

/** In-memory TMS with the same paging and filter semantics as the real API. */
export class FakeTms implements TmsApi {
  calls = 0;
  readonly loads = new Map<string, TmsLoad[]>();
  readonly customers = new Map<string, string>();
  documents = new Map<string, TmsDocument[]>();
  failCodes = new Set<string>();

  add(load: TmsLoad): TmsLoad {
    const list = this.loads.get(load.customerCode) ?? [];
    const i = list.findIndex((l) => l.loadId === load.loadId);
    if (i >= 0) list[i] = load;
    else list.push(load);
    this.loads.set(load.customerCode, list);
    return load;
  }

  async getCustomer(code: string): Promise<TmsCustomer | null> {
    this.calls += 1;
    const name = this.customers.get(code);
    return name ? { code, name, active: true } : null;
  }

  async listLoads(q: LoadQuery): Promise<TmsLoadPage> {
    this.calls += 1;
    if (this.failCodes.has(q.customerCode)) throw new Error(`TMS error for ${q.customerCode}`);
    const pageSize = q.pageSize ?? 100;
    const page = q.page ?? 1;
    const all = (this.loads.get(q.customerCode) ?? [])
      .filter((l) => !q.updatedSince || Date.parse(l.updatedAt) >= q.updatedSince.getTime())
      .filter(
        (l) =>
          !q.pickupFrom ||
          Date.parse(l.origin.appointmentStart ?? l.updatedAt) >= q.pickupFrom.getTime(),
      )
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    const start = (page - 1) * pageSize;
    return {
      data: all.slice(start, start + pageSize),
      page,
      pageSize,
      totalCount: all.length,
      hasMore: start + pageSize < all.length,
    };
  }

  async listDocuments(loadId: string): Promise<TmsDocument[] | null> {
    this.calls += 1;
    return this.documents.get(loadId) ?? null;
  }

  async downloadDocument(loadId: string, documentId: string) {
    this.calls += 1;
    const doc = this.documents.get(loadId)?.find((d) => d.id === documentId);
    return doc
      ? { body: Buffer.from(`%PDF-1.4 ${doc.type} ${loadId}`), contentType: 'application/pdf' }
      : null;
  }
}
