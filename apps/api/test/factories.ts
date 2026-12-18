import { randomBytes, randomUUID } from 'node:crypto';
import {
  type Account,
  type Prisma,
  type Shipment,
  type ShipmentStatus,
  type User,
  type UserRole,
} from '../src/generated/prisma/client';
import { prisma } from '../src/db/prisma';

/** Unique, slug-safe suffix so test files never collide with each other's rows. */
export function uniq(prefix = 't'): string {
  return `${prefix}${randomBytes(4).toString('hex')}`;
}

export async function createAccount(
  overrides: Partial<Prisma.AccountUncheckedCreateInput> = {},
): Promise<Account> {
  const slug = overrides.slug ?? uniq('acct-');
  return prisma.account.create({
    data: {
      name: `Account ${slug}`,
      slug,
      accentColor: '#1d4ed8',
      timeZone: 'America/New_York',
      ...overrides,
    },
  });
}

export async function createCode(accountId: string, code = uniq('C').toUpperCase()) {
  return prisma.tmsCode.create({
    data: { code, accountId, addedBy: 'ops@test', backfillStatus: 'NOT_NEEDED' },
  });
}

export async function createUser(
  accountId: string,
  overrides: Partial<Prisma.UserUncheckedCreateInput> & { role?: UserRole } = {},
): Promise<User> {
  return prisma.user.create({
    data: {
      accountId,
      email: `${uniq('user')}@example.com`,
      status: 'ACTIVE',
      role: 'CUSTOMER_USER',
      ...overrides,
    },
  });
}

let loadSeq = 0;

export async function createShipment(
  accountId: string,
  overrides: Partial<Prisma.ShipmentUncheckedCreateInput> & { status?: ShipmentStatus } = {},
): Promise<Shipment> {
  loadSeq += 1;
  const loadNumber = overrides.loadNumber ?? `L${Date.now().toString().slice(-6)}${loadSeq}`;
  return prisma.shipment.create({
    data: {
      accountId,
      tmsLoadId: overrides.tmsLoadId ?? randomUUID(),
      tmsCustomerCode: 'TEST',
      loadNumber,
      status: 'IN_TRANSIT',
      tmsStatus: 'ENROUTE',
      originCity: 'Columbus',
      originState: 'OH',
      destinationCity: 'Chicago',
      destinationState: 'IL',
      pickupAppointmentStart: new Date(),
      tmsUpdatedAt: new Date(),
      ...overrides,
    },
  });
}
