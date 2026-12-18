import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../db/prisma';
import { createAccount } from '../../test/factories';
import { buildTestApp } from '../../test/app';
import { on } from '../../test/http';
import { storeLogo } from './logo-service';

afterAll(() => prisma.$disconnect());

const { app, storage } = buildTestApp();

describe('GET /api/branding/logo', () => {
  it('serves the account’s logo publicly with safe headers', async () => {
    const account = await createAccount();
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" onload="alert(1)"><rect width="10" height="10"/></svg>';
    const { key, contentType } = await storeLogo(storage, account.id, Buffer.from(svg));
    const updated = await prisma.account.update({
      where: { id: account.id },
      data: { logoKey: key, logoContentType: contentType, logoUpdatedAt: new Date() },
    });

    const branding = await on(app, account.slug).get('/api/branding');
    expect(branding.body.logoUrl).toBe(`/api/branding/logo?v=${updated.logoUpdatedAt!.getTime()}`);

    const res = await on(app, account.slug).get(branding.body.logoUrl);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^image\/svg\+xml/);
    expect(res.headers['content-security-policy']).toContain('sandbox');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toContain('immutable');
    expect(String(res.body)).not.toContain('onload');
  });

  it('answers 404 when the account has no logo', async () => {
    const account = await createAccount();
    expect((await on(app, account.slug).get('/api/branding/logo')).status).toBe(404);
  });

  it('serves nothing for an inactive account', async () => {
    const account = await createAccount({ status: 'INACTIVE' });
    const res = await on(app, account.slug).get('/api/branding/logo');
    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Portal not found.');
  });
});
