import { type z, type ZodTypeAny } from 'zod';
import { type SlidingWindowLimiter } from '../lib/rate-limiter';
import {
  type DocumentContent,
  type LoadQuery,
  type TmsApi,
  type TmsCustomer,
  type TmsDocument,
  type TmsLoadPage,
  tmsCustomerSchema,
  tmsDocumentListSchema,
  tmsLoadPageSchema,
} from './types';

export class TmsError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface TmsClientOptions {
  baseUrl: string;
  apiKey: string;
  limiter: SlidingWindowLimiter;
  timeoutMs?: number;
  maxAttempts?: number;
  maxDocumentBytes?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** REST client for the TMS. Every call waits for the shared per-minute budget first. */
export class TmsHttpClient implements TmsApi {
  /** Calls made, for sync-run statistics. */
  calls = 0;

  constructor(private readonly opts: TmsClientOptions) {}

  async getCustomer(code: string): Promise<TmsCustomer | null> {
    return this.getJson(`/v1/customers/${encodeURIComponent(code)}`, tmsCustomerSchema);
  }

  async listLoads(q: LoadQuery): Promise<TmsLoadPage> {
    const params = new URLSearchParams({
      customerCode: q.customerCode,
      page: String(q.page ?? 1),
      pageSize: String(q.pageSize ?? 100),
    });
    if (q.updatedSince) params.set('updatedSince', q.updatedSince.toISOString());
    if (q.pickupFrom) params.set('pickupFrom', q.pickupFrom.toISOString());
    const page = await this.getJson(`/v1/loads?${params}`, tmsLoadPageSchema);
    if (!page) throw new TmsError(`TMS does not know customer code ${q.customerCode}`, 404);
    return page;
  }

  async listDocuments(loadId: string): Promise<TmsDocument[] | null> {
    const res = await this.getJson(
      `/v1/loads/${encodeURIComponent(loadId)}/documents`,
      tmsDocumentListSchema,
    );
    return res ? res.data : null;
  }

  async downloadDocument(loadId: string, documentId: string): Promise<DocumentContent | null> {
    const res = await this.fetchWithRetry(
      `/v1/loads/${encodeURIComponent(loadId)}/documents/${encodeURIComponent(documentId)}/content`,
    );
    if (!res) return null;
    const max = this.opts.maxDocumentBytes ?? 25 * 1024 * 1024;
    const length = Number(res.headers.get('content-length') ?? 0);
    if (length > max) throw new TmsError('Document is too large');
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > max) throw new TmsError('Document is too large');
    return { body, contentType: res.headers.get('content-type') ?? 'application/octet-stream' };
  }

  private async getJson<S extends ZodTypeAny>(
    path: string,
    schema: S,
  ): Promise<z.output<S> | null> {
    const res = await this.fetchWithRetry(path);
    if (!res) return null;
    const parsed = schema.safeParse(await res.json());
    if (!parsed.success) {
      throw new TmsError(
        `Unexpected TMS response for ${path.split('?')[0]}: ${parsed.error.message}`,
      );
    }
    return parsed.data as z.output<S>;
  }

  /** null on 404. Retries 429 (honouring Retry-After), 5xx and network errors. */
  private async fetchWithRetry(path: string): Promise<Response | null> {
    const attempts = this.opts.maxAttempts ?? 4;
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    let lastError: unknown;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      await this.opts.limiter.acquire();
      this.calls += 1;
      let res: Response;
      try {
        res = await fetch(`${this.opts.baseUrl.replace(/\/$/, '')}${path}`, {
          headers: { Authorization: `Bearer ${this.opts.apiKey}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(this.opts.timeoutMs ?? 20_000),
        });
      } catch (err) {
        lastError = err;
        await sleep(500 * 2 ** (attempt - 1));
        continue;
      }
      if (res.status === 404) return null;
      if (res.ok) return res;
      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('retry-after'));
        const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 5_000;
        this.opts.limiter.pause(waitMs);
        lastError = new TmsError('TMS rate limit reached', 429);
        continue;
      }
      if (res.status >= 500) {
        lastError = new TmsError(`TMS error ${res.status}`, res.status);
        await sleep(500 * 2 ** (attempt - 1));
        continue;
      }
      throw new TmsError(`TMS refused the request (${res.status})`, res.status);
    }
    throw lastError instanceof Error ? lastError : new TmsError('TMS request failed');
  }
}
