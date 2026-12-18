import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from './prisma';
import { withTenant } from './tenant';
import { createAccount, createCode, createShipment, createUser, uniq } from '../../test/factories';

afterAll(() => prisma.$disconnect());

describe('database rules', () => {
  it('maps a TMS customer code to only one account', async () => {
    const a = await createAccount();
    const b = await createAccount();
    const code = uniq('P').toUpperCase();
    await createCode(a.id, code);
    await expect(createCode(b.id, code)).rejects.toMatchObject({ code: 'P2002' });
  });

  it('refuses reserved and malformed slugs even if the API is bypassed', async () => {
    for (const slug of ['admin', 'www', 'Acme', '-acme', 'ab', 'a_b-c']) {
      await expect(createAccount({ slug })).rejects.toThrow();
    }
  });

  it('never lets a slug change after creation', async () => {
    const a = await createAccount();
    await expect(
      prisma.account.update({ where: { id: a.id }, data: { slug: uniq('new-') } }),
    ).rejects.toThrow(/slug cannot be changed/);
  });

  it('never moves a shipment to another account', async () => {
    const a = await createAccount();
    const b = await createAccount();
    const s = await createShipment(a.id);
    await expect(
      prisma.shipment.update({ where: { id: s.id }, data: { accountId: b.id } }),
    ).rejects.toThrow(/account_id cannot be changed/);
  });

  it('never moves a user to another account', async () => {
    const a = await createAccount();
    const b = await createAccount();
    const u = await createUser(a.id);
    await expect(
      prisma.user.update({ where: { id: u.id }, data: { accountId: b.id } }),
    ).rejects.toThrow(/account_id cannot be changed/);
  });

  it('refuses an event that points at another account’s shipment', async () => {
    const a = await createAccount();
    const b = await createAccount();
    const s = await createShipment(a.id);
    await expect(
      prisma.shipmentEvent.create({
        data: {
          shipmentId: s.id,
          accountId: b.id,
          tmsEventId: 'e1',
          description: 'Picked up',
          occurredAt: new Date(),
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('refuses a session whose account differs from its user’s account', async () => {
    const a = await createAccount();
    const b = await createAccount();
    const u = await createUser(a.id);
    await expect(
      prisma.session.create({
        data: { id: uniq('s'), userId: u.id, accountId: b.id, expiresAt: new Date() },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('keeps change history append-only', async () => {
    const a = await createAccount();
    const ev = await prisma.auditEvent.create({
      data: {
        accountId: a.id,
        actorType: 'STAFF',
        actorEmail: 'ops@test',
        action: 'ACCOUNT_CREATED',
        summary: 'Created',
      },
    });
    await expect(
      prisma.auditEvent.update({ where: { id: ev.id }, data: { summary: 'Edited' } }),
    ).rejects.toThrow(/append-only/);
    await expect(prisma.auditEvent.delete({ where: { id: ev.id } })).rejects.toThrow(/append-only/);
    await expect(prisma.$executeRawUnsafe('TRUNCATE audit_events')).rejects.toThrow(
      /append-only|cannot truncate/,
    );
    await expect(
      prisma.auditEvent.findUniqueOrThrow({ where: { id: ev.id } }),
    ).resolves.toMatchObject({ summary: 'Created' });
  });
});

describe('row-level security (second separation layer)', () => {
  it('shows a tenant transaction only its own shipments, even with no filter at all', async () => {
    const a = await createAccount();
    const b = await createAccount();
    const sa = await createShipment(a.id);
    const sb = await createShipment(b.id);

    const seenByA = await withTenant(a.id, (tx) => tx.shipment.findMany());
    const ids = seenByA.map((s) => s.id);
    expect(ids).toContain(sa.id);
    expect(ids).not.toContain(sb.id);
    expect(new Set(seenByA.map((s) => s.accountId))).toEqual(new Set([a.id]));

    const direct = await withTenant(a.id, (tx) => tx.shipment.findUnique({ where: { id: sb.id } }));
    expect(direct).toBeNull();
  });

  it('hides other accounts’ users, sessions, events and the other account itself', async () => {
    const a = await createAccount();
    const b = await createAccount();
    await createUser(a.id);
    const ub = await createUser(b.id);
    const sb = await createShipment(b.id);
    await prisma.shipmentEvent.create({
      data: {
        shipmentId: sb.id,
        accountId: b.id,
        tmsEventId: 'x',
        description: 'Delivered',
        occurredAt: new Date(),
      },
    });

    await withTenant(a.id, async (tx) => {
      expect(await tx.user.findFirst({ where: { id: ub.id } })).toBeNull();
      expect(await tx.user.findMany({ where: { email: ub.email } })).toEqual([]);
      expect(await tx.shipmentEvent.count({ where: { shipmentId: sb.id } })).toBe(0);
      expect(await tx.account.findUnique({ where: { id: b.id } })).toBeNull();
      expect((await tx.account.findMany()).map((x) => x.id)).toEqual([a.id]);
    });
  });

  it('refuses to write rows into another account', async () => {
    const a = await createAccount();
    const b = await createAccount();
    await expect(
      withTenant(a.id, (tx) =>
        tx.user.create({ data: { accountId: b.id, email: `${uniq('x')}@example.com` } }),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('cannot update another account’s users even by id', async () => {
    const a = await createAccount();
    const b = await createAccount();
    const ub = await createUser(b.id, { name: 'Original' });
    const result = await withTenant(a.id, (tx) =>
      tx.user.updateMany({ where: { id: ub.id }, data: { name: 'Hacked' } }),
    );
    expect(result.count).toBe(0);
    const fresh = await prisma.user.findUniqueOrThrow({ where: { id: ub.id } });
    expect(fresh.name).toBe('Original');
  });

  it('has no access at all to code mappings, alert deliveries or staff tables', async () => {
    const a = await createAccount();
    await expect(withTenant(a.id, (tx) => tx.tmsCode.findMany())).rejects.toThrow(
      /permission denied/,
    );
    await expect(withTenant(a.id, (tx) => tx.staffUser.findMany())).rejects.toThrow(
      /permission denied/,
    );
    await expect(withTenant(a.id, (tx) => tx.alertDelivery.findMany())).rejects.toThrow(
      /permission denied/,
    );
  });

  it('hides other accounts’ proof-of-delivery links and refuses to move them', async () => {
    const a = await createAccount();
    const b = await createAccount();
    const load = await createShipment(a.id);
    const link = await prisma.documentLink.create({
      data: {
        tokenHash: uniq('hash'),
        accountId: a.id,
        shipmentId: load.id,
        documentType: 'POD',
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const where = { tokenHash: link.tokenHash };
    expect(await withTenant(a.id, (tx) => tx.documentLink.findUnique({ where }))).not.toBeNull();
    expect(await withTenant(b.id, (tx) => tx.documentLink.findUnique({ where }))).toBeNull();
    expect(
      await withTenant(b.id, (tx) =>
        tx.documentLink.updateMany({ where, data: { lastUsedAt: new Date() } }),
      ),
    ).toEqual({ count: 0 });
    await expect(
      withTenant(a.id, (tx) => tx.documentLink.create({ data: { ...link, tokenHash: uniq('h') } })),
    ).rejects.toThrow(/permission denied/);
    // A link must point at a load of the same account.
    await expect(
      prisma.documentLink.create({ data: { ...link, tokenHash: uniq('h'), accountId: b.id } }),
    ).rejects.toThrow();
    await expect(
      prisma.documentLink.update({ where, data: { accountId: b.id } }),
    ).rejects.toThrow();
  });

  it('resets the role when the transaction ends', async () => {
    const a = await createAccount();
    await withTenant(a.id, (tx) => tx.shipment.count());
    const [row] = await prisma.$queryRaw<{ role: string }[]>`SELECT current_user AS role`;
    expect(row?.role).not.toBe('portal_tenant');
  });

  it('rejects a missing or malformed account id', async () => {
    await expect(withTenant('', (tx) => tx.shipment.findMany())).rejects.toThrow();
    await expect(withTenant("x' OR 1=1 --", (tx) => tx.shipment.findMany())).rejects.toThrow();
  });
});
