import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createSandboxApp } from './app';

const KEY = 'k';
const NOW = Date.parse('2026-12-01T15:00:00Z');
const app = createSandboxApp({ apiKey: KEY, now: () => NOW, callsPerMinute: 1000 });
const get = (path: string) => request(app).get(path).set('Authorization', `Bearer ${KEY}`);

describe('TMS sandbox', () => {
  it('requires the API key', async () => {
    expect((await request(app).get('/v1/customers/ACME01')).status).toBe(401);
  });

  it('knows sandbox customers and TEST* codes', async () => {
    expect((await get('/v1/customers/ACME01')).body.name).toBe('Acme Foods - Columbus Plant');
    expect((await get('/v1/customers/TESTXYZ')).status).toBe(200);
    expect((await get('/v1/customers/NOPE')).status).toBe(404);
  });

  it('pages loads and filters by update time', async () => {
    const first = await get('/v1/loads?customerCode=ACME01&pageSize=10');
    expect(first.status).toBe(200);
    expect(first.body.data).toHaveLength(10);
    expect(first.body.totalCount).toBeGreaterThan(40);
    expect(first.body.hasMore).toBe(true);

    const since = new Date(NOW - 86_400_000).toISOString();
    const recent = await get(`/v1/loads?customerCode=ACME01&updatedSince=${since}&pageSize=100`);
    expect(recent.body.totalCount).toBeLessThan(first.body.totalCount);
    for (const load of recent.body.data) {
      expect(Date.parse(load.updatedAt)).toBeGreaterThanOrEqual(Date.parse(since));
    }
  });

  it('is deterministic', async () => {
    const a = await get('/v1/loads?customerCode=GLOBEX01&pageSize=5');
    const b = await get('/v1/loads?customerCode=GLOBEX01&pageSize=5');
    expect(a.body).toEqual(b.body);
  });

  it('serves documents, including rate confirmations the portal must never show', async () => {
    const loads = await get('/v1/loads?customerCode=ACME01&pageSize=100');
    const delivered = loads.body.data.find((l: { status: string }) => l.status === 'DELIVERED');
    const docs = await get(`/v1/loads/${delivered.loadId}/documents`);
    const types = docs.body.data.map((d: { type: string }) => d.type);
    expect(types).toEqual(expect.arrayContaining(['RATE_CONFIRMATION', 'BOL', 'POD']));
    const pod = docs.body.data.find((d: { type: string }) => d.type === 'POD');
    const content = await get(`/v1/loads/${delivered.loadId}/documents/${pod.id}/content`);
    expect(content.status).toBe(200);
    expect(content.headers['content-type']).toBe('application/pdf');
    expect(String(content.body.subarray(0, 8))).toContain('%PDF');
  });

  it('enforces the per-minute call limit with Retry-After', async () => {
    const limited = createSandboxApp({ apiKey: KEY, callsPerMinute: 2 });
    const call = () =>
      request(limited).get('/v1/customers/ACME01').set('Authorization', `Bearer ${KEY}`);
    expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(200);
    const third = await call();
    expect(third.status).toBe(429);
    expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);
  });
});
