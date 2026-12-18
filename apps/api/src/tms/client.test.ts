import { type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSandboxApp } from '@portal/tms-sandbox';
import { SlidingWindowLimiter } from '../lib/rate-limiter';
import { TmsHttpClient } from './client';
import { mapLoad } from './load-mapper';

let server: Server;
let limitedServer: Server;
let baseUrl: string;
let limitedUrl: string;

function listen(app: ReturnType<typeof createSandboxApp>): Promise<[Server, string]> {
  return new Promise((resolve) => {
    const s = app.listen(0, () =>
      resolve([s, `http://127.0.0.1:${(s.address() as AddressInfo).port}`]),
    );
  });
}

beforeAll(async () => {
  [server, baseUrl] = await listen(createSandboxApp({ apiKey: 'k', callsPerMinute: 10_000 }));
  [limitedServer, limitedUrl] = await listen(createSandboxApp({ apiKey: 'k', callsPerMinute: 1 }));
});
afterAll(() => {
  server.close();
  limitedServer.close();
});

const client = (url = baseUrl, sleep?: (ms: number) => Promise<void>) =>
  new TmsHttpClient({
    baseUrl: url,
    apiKey: 'k',
    limiter: new SlidingWindowLimiter(10_000),
    ...(sleep ? { sleep } : {}),
  });

describe('TmsHttpClient against the TMS sandbox', () => {
  it('looks up customers and returns null for unknown codes', async () => {
    const c = client();
    expect(await c.getCustomer('ACME01')).toEqual({
      code: 'ACME01',
      name: 'Acme Foods - Columbus Plant',
      active: true,
    });
    expect(await c.getCustomer('NOPE')).toBeNull();
  });

  it('lists loads and drops carrier details at the boundary', async () => {
    const page = await client().listLoads({ customerCode: 'ACME01', pageSize: 20 });
    expect(page.data.length).toBe(20);
    for (const load of page.data) {
      expect(load).not.toHaveProperty('carrier');
      expect(JSON.stringify(load)).not.toMatch(/rateUsd|Red Line|Blue Ridge|Prairie Freight/);
    }
    const { fields } = mapLoad(page.data[0]!, new Date());
    expect(Object.keys(fields)).not.toContain('carrier');
  });

  it('downloads documents', async () => {
    const c = client();
    const page = await c.listLoads({ customerCode: 'GLOBEX01', pageSize: 100 });
    const delivered = page.data.find((l) => l.status === 'DELIVERED')!;
    const docs = await c.listDocuments(delivered.loadId);
    const pod = docs!.find((d) => d.type === 'POD')!;
    const content = await c.downloadDocument(delivered.loadId, pod.id);
    expect(content!.contentType).toBe('application/pdf');
    expect(content!.body.subarray(0, 4).toString()).toBe('%PDF');
    expect(await c.downloadDocument('NOPE', 'NOPE')).toBeNull();
  });

  it('waits and retries when the TMS answers 429', async () => {
    const waits: number[] = [];
    let clock = Date.now();
    const limiter = new SlidingWindowLimiter(
      10_000,
      () => clock,
      async (ms) => {
        waits.push(ms);
        clock += ms;
      },
    );
    const c = new TmsHttpClient({
      baseUrl: limitedUrl,
      apiKey: 'k',
      limiter,
      maxAttempts: 2,
      sleep: async () => {},
    });
    await c.getCustomer('ACME01');
    await expect(c.getCustomer('ACME01')).rejects.toThrow(/rate limit/);
    expect(waits.some((ms) => ms > 1000)).toBe(true);
    expect(c.calls).toBe(3);
  });
});
