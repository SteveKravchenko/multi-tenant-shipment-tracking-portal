/**
 * Deterministic sandbox freight. Every load is derived from its customer code and the clock,
 * so the data moves forward in time like a real TMS (loads get picked up, run late, deliver)
 * without any stored state.
 */

export interface SandboxStop {
  name: string;
  city: string;
  state: string;
  postalCode: string;
  appointmentStart: string;
  appointmentEnd: string;
  arrivedAt: string | null;
  departedAt: string | null;
}

export interface SandboxEvent {
  id: string;
  code: string;
  description: string;
  occurredAt: string;
  city: string | null;
  state: string | null;
}

export interface SandboxDocument {
  id: string;
  type: 'BOL' | 'POD' | 'INVOICE' | 'RATE_CONFIRMATION' | 'OTHER';
  fileName: string;
  contentType: string;
  createdAt: string;
}

export interface SandboxLoad {
  loadId: string;
  loadNumber: string;
  customerCode: string;
  status: string;
  poNumber: string | null;
  bolNumber: string | null;
  customerReference: string | null;
  origin: SandboxStop;
  destination: SandboxStop;
  equipmentType: string;
  weightLbs: number;
  pieces: number;
  eta: string | null;
  lateFlag: boolean;
  lastLocation: { city: string; state: string; at: string } | null;
  events: SandboxEvent[];
  documents: SandboxDocument[];
  /** What the broker pays the carrier. Customers must never see this. */
  carrier: { name: string; rateUsd: number } | null;
  createdAt: string;
  updatedAt: string;
}

export const SANDBOX_CUSTOMERS: Record<string, string> = {
  ACME01: 'Acme Foods - Columbus Plant',
  ACME02: 'Acme Foods - Dayton Plant',
  GLOBEX01: 'Globex Industrial Supply',
  INITECH01: 'Initech Distribution',
  UMBRELLA01: 'Umbrella Manufacturing',
  FIRST01: 'Buckeye Appliance Co.',
};

/** Codes starting with TEST exist on demand, so tests can always use fresh codes. */
export function customerName(code: string): string | null {
  if (SANDBOX_CUSTOMERS[code]) return SANDBOX_CUSTOMERS[code]!;
  if (/^TEST[A-Z0-9_-]*$/.test(code)) return `Sandbox Customer ${code}`;
  return null;
}

const PLACES: Array<[string, string, string, string]> = [
  ['Acme Foods DC', 'Columbus', 'OH', '43215'],
  ['Dayton Plant', 'Dayton', 'OH', '45402'],
  ['Midwest Grocers', 'Chicago', 'IL', '60607'],
  ['Hoosier Cold Storage', 'Indianapolis', 'IN', '46204'],
  ['Great Lakes Retail', 'Detroit', 'MI', '48226'],
  ['Bluegrass Foods', 'Louisville', 'KY', '40202'],
  ['Steel City Supply', 'Pittsburgh', 'PA', '15222'],
  ['Music City Market', 'Nashville', 'TN', '37203'],
  ['Gateway Distribution', 'St. Louis', 'MO', '63101'],
  ['Queen City Warehouse', 'Cincinnati', 'OH', '45202'],
  ['Lakeshore DC', 'Cleveland', 'OH', '44113'],
  ['Peach State Foods', 'Atlanta', 'GA', '30303'],
];

const EQUIPMENT = ['Dry van 53ft', 'Reefer 53ft', 'Flatbed 48ft'];
const CARRIERS = ['Red Line Transport', 'Blue Ridge Carriers', 'Prairie Freight LLC'];

function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HOUR = 3600_000;
const DAY = 24 * HOUR;
/** History the sandbox can serve, and loads already booked ahead. */
export const HISTORY_DAYS = 120;
const FUTURE_DAYS = 7;

interface Plan {
  loadId: string;
  loadNumber: string;
  customerCode: string;
  pickupAt: number;
  transitHours: number;
  delayHours: number;
  cancelled: boolean;
  origin: [string, string, string, string];
  destination: [string, string, string, string];
  poNumber: string;
  bolNumber: string;
  customerReference: string | null;
  equipmentType: string;
  weightLbs: number;
  pieces: number;
  carrier: string;
  rateUsd: number;
}

/** Fixed schedule of loads per code, independent of the current time. */
function planLoads(code: string, now: number): Plan[] {
  const plans: Plan[] = [];
  const today = Math.floor(now / DAY);
  for (let day = today - HISTORY_DAYS; day <= today + FUTURE_DAYS; day++) {
    const r = rng(hashString(`${code}:${day}`));
    const count = r() < 0.55 ? 1 : r() < 0.25 ? 2 : 0;
    for (let n = 0; n < count; n++) {
      const o = Math.floor(r() * PLACES.length);
      let d = Math.floor(r() * PLACES.length);
      if (d === o) d = (d + 1) % PLACES.length;
      const seq = hashString(`${code}:${day}:${n}`);
      // 13:00 UTC is 8-9 AM in Ohio; pickups between 8 AM and 3 PM local.
      const pickupAt = day * DAY + 13 * HOUR + Math.floor(r() * 7) * HOUR;
      plans.push({
        loadId: `LD${seq.toString(36).toUpperCase()}`,
        loadNumber: `BF${String(seq % 1_000_000).padStart(6, '0')}`,
        customerCode: code,
        pickupAt,
        transitHours: 10 + Math.floor(r() * 40),
        delayHours: r() < 0.15 ? 3 + Math.floor(r() * 8) : 0,
        cancelled: r() < 0.03,
        origin: PLACES[o]!,
        destination: PLACES[d]!,
        poNumber: `PO-${Math.floor(r() * 900000 + 100000)}`,
        bolNumber: `BOL${Math.floor(r() * 9000000 + 1000000)}`,
        customerReference: r() < 0.6 ? `REF-${Math.floor(r() * 90000 + 10000)}` : null,
        equipmentType: EQUIPMENT[Math.floor(r() * EQUIPMENT.length)]!,
        weightLbs: 8000 + Math.floor(r() * 34000),
        pieces: 4 + Math.floor(r() * 22),
        carrier: CARRIERS[Math.floor(r() * CARRIERS.length)]!,
        rateUsd: 900 + Math.floor(r() * 2600),
      });
    }
  }
  return plans;
}

const iso = (ms: number) => new Date(ms).toISOString();

function stop(place: [string, string, string, string], apptStart: number): SandboxStop {
  return {
    name: place[0],
    city: place[1],
    state: place[2],
    postalCode: place[3],
    appointmentStart: iso(apptStart),
    appointmentEnd: iso(apptStart + 2 * HOUR),
    arrivedAt: null,
    departedAt: null,
  };
}

/** The load as the TMS would return it at time `now`, or null if not booked yet. */
function materialize(p: Plan, now: number): SandboxLoad | null {
  const createdAt = p.pickupAt - 4 * DAY;
  if (createdAt > now) return null;

  const deliveryAppt = p.pickupAt + p.transitHours * HOUR;
  const actualArrival = deliveryAppt + p.delayHours * HOUR;
  const o = stop(p.origin, p.pickupAt);
  const d = stop(p.destination, deliveryAppt);

  type Step = { at: number; code: string; description: string; place: [string, string] | null };
  const steps: Step[] = [
    { at: createdAt, code: 'AVAILABLE', description: 'Load booked', place: null },
    { at: p.pickupAt - 3 * DAY, code: 'COVERED', description: 'Carrier assigned', place: null },
  ];
  if (p.cancelled) {
    steps.push({
      at: p.pickupAt - 2 * DAY,
      code: 'CANCELLED',
      description: 'Load cancelled',
      place: null,
    });
  } else {
    const oPlace: [string, string] = [p.origin[1], p.origin[2]];
    const dPlace: [string, string] = [p.destination[1], p.destination[2]];
    steps.push(
      {
        at: p.pickupAt - 1 * DAY,
        code: 'DISPATCHED',
        description: 'Truck dispatched',
        place: null,
      },
      {
        at: p.pickupAt - 0.5 * HOUR,
        code: 'AT_SHIPPER',
        description: 'Arrived at pickup',
        place: oPlace,
      },
      { at: p.pickupAt + 1.5 * HOUR, code: 'LOADED', description: 'Picked up', place: oPlace },
    );
    for (let t = p.pickupAt + 8 * HOUR; t < actualArrival - 2 * HOUR; t += 8 * HOUR) {
      const frac = (t - p.pickupAt) / (actualArrival - p.pickupAt);
      const place = frac < 0.5 ? oPlace : dPlace;
      steps.push({ at: t, code: 'IN_TRANSIT', description: 'In transit, location update', place });
    }
    steps.push(
      {
        at: actualArrival,
        code: 'AT_CONSIGNEE',
        description: 'Arrived at delivery',
        place: dPlace,
      },
      { at: actualArrival + 2 * HOUR, code: 'DELIVERED', description: 'Delivered', place: dPlace },
    );
  }

  const happened = steps.filter((s) => s.at <= now);
  const last = happened[happened.length - 1]!;
  const events: SandboxEvent[] = happened.map((s, i) => ({
    id: `${p.loadId}-E${i}`,
    code: s.code,
    description: s.description,
    occurredAt: iso(s.at),
    city: s.place?.[0] ?? null,
    state: s.place?.[1] ?? null,
  }));
  const reached = (code: string) => happened.find((s) => s.code === code)?.at;

  if (reached('AT_SHIPPER')) o.arrivedAt = iso(reached('AT_SHIPPER')!);
  if (reached('LOADED')) o.departedAt = iso(reached('LOADED')!);
  if (reached('AT_CONSIGNEE')) d.arrivedAt = iso(reached('AT_CONSIGNEE')!);
  if (reached('DELIVERED')) d.departedAt = iso(reached('DELIVERED')!);

  const pickedUp = reached('LOADED') !== undefined;
  const delivered = last.code === 'DELIVERED';
  // The delay becomes known once the truck is rolling.
  const eta = p.cancelled
    ? null
    : delivered
      ? d.arrivedAt
      : iso(pickedUp ? actualArrival : deliveryAppt);
  const lateFlag = !p.cancelled && pickedUp && p.delayHours > 0;
  const lastPing = [...happened].reverse().find((s) => s.place);

  const documents: SandboxDocument[] = [];
  const doc = (type: SandboxDocument['type'], at: number, name: string) =>
    documents.push({
      id: `${p.loadId}-${type}`,
      type,
      fileName: `${p.loadNumber}-${name}.pdf`,
      contentType: 'application/pdf',
      createdAt: iso(at),
    });
  if (reached('DISPATCHED')) doc('RATE_CONFIRMATION', reached('DISPATCHED')!, 'rate-confirmation');
  if (pickedUp) doc('BOL', reached('LOADED')!, 'bol');
  if (delivered) {
    doc('POD', reached('DELIVERED')!, 'pod');
    if (reached('DELIVERED')! + DAY <= now) doc('INVOICE', reached('DELIVERED')! + DAY, 'invoice');
  }
  const docTimes = documents.map((x) => Date.parse(x.createdAt));

  return {
    loadId: p.loadId,
    loadNumber: p.loadNumber,
    customerCode: p.customerCode,
    status: last.code === 'LOADED' ? 'IN_TRANSIT' : last.code,
    poNumber: p.poNumber,
    bolNumber: p.bolNumber,
    customerReference: p.customerReference,
    origin: o,
    destination: d,
    equipmentType: p.equipmentType,
    weightLbs: p.weightLbs,
    pieces: p.pieces,
    eta,
    lateFlag,
    lastLocation: lastPing
      ? { city: lastPing.place![0], state: lastPing.place![1], at: iso(lastPing.at) }
      : null,
    events,
    documents,
    carrier: reached('COVERED') ? { name: p.carrier, rateUsd: p.rateUsd } : null,
    createdAt: iso(createdAt),
    updatedAt: iso(Math.max(last.at, ...docTimes)),
  };
}

export function loadsFor(code: string, now: number): SandboxLoad[] {
  return planLoads(code, now)
    .map((p) => materialize(p, now))
    .filter((l): l is SandboxLoad => l !== null);
}

export function findLoad(loadId: string, now: number): SandboxLoad | null {
  for (const code of knownCodesCache) {
    const hit = loadsFor(code, now).find((l) => l.loadId === loadId);
    if (hit) return hit;
  }
  return null;
}

/** Codes seen so far (fixed customers plus any TEST* code that was queried). */
const knownCodesCache = new Set<string>(Object.keys(SANDBOX_CUSTOMERS));

export function rememberCode(code: string): void {
  knownCodesCache.add(code);
}
