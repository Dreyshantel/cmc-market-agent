import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** CMC's standard envelope: every Pro API response has `status` and `data`. */
export type CmcStatus = {
  timestamp: string;
  error_code: number | string;
  error_message: string | null;
  elapsed?: number;
  credit_count?: number;
  notice?: string | null;
};

export type CmcCall = {
  endpoint: string;
  params: Record<string, string>;
  status: number;
  creditCount: number;
  cached: boolean;
  elapsedMs: number;
  at: string;
};

export type Params = Record<string, string | number | boolean | undefined>;

/** A CMC error the agent can explain to the user (plan limits, bad symbol, rate limit). */
export class CmcError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number,
    readonly errorCode: number | string | undefined,
    readonly endpoint: string,
  ) {
    super(message);
    this.name = 'CmcError';
  }

  /** 1006/1014 = endpoint or data range not in the current plan. */
  get isPlanLimit(): boolean {
    return this.httpStatus === 403 || ['1006', '1014'].includes(String(this.errorCode));
  }
}

export type CmcClientOptions = {
  apiKey: string;
  baseUrl?: string;
  cacheTtlMs?: number;
  samplesDir?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
};

/**
 * Thin CoinMarketCap Pro API client:
 * - sends the key only in the X-CMC_PRO_API_KEY header (never in the URL);
 * - caches identical GETs for a short TTL so repeated agent questions don't burn credits;
 * - records every call (endpoint, credits, latency) so the UI can show its sources;
 * - optionally writes each real response to samples/ as proof of live API calls.
 */
type Cache = Map<string, { expires: number; body: unknown }>;

const MAX_LOG = 500;

export class CmcClient {
  private readonly log: CmcCall[] = [];
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;

  constructor(
    private readonly options: CmcClientOptions,
    private readonly cache: Cache = new Map(),
  ) {
    this.baseUrl = (options.baseUrl ?? 'https://pro-api.coinmarketcap.com').replace(/\/+$/, '');
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.now ?? Date.now;
  }

  /**
   * A client that shares this one's cache but keeps its own call log, so concurrent
   * web requests each report only their own sources.
   */
  scoped(): CmcClient {
    return new CmcClient(this.options, this.cache);
  }

  get calls(): readonly CmcCall[] {
    return this.log;
  }

  get creditsUsed(): number {
    return this.log.reduce((sum, c) => sum + (c.cached ? 0 : c.creditCount), 0);
  }

  async get<T = unknown>(endpoint: string, params: Params = {}): Promise<T> {
    const clean = Object.fromEntries(
      Object.entries(params)
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => [k, String(v)]),
    ) as Record<string, string>;
    const query = new URLSearchParams(clean).toString();
    const url = `${this.baseUrl}${endpoint}${query ? `?${query}` : ''}`;
    const started = this.now();

    const hit = this.cache.get(url);
    if (hit && hit.expires > started) {
      this.record({ endpoint, params: clean, status: 200, creditCount: 0, cached: true, elapsedMs: 0 });
      return hit.body as T;
    }

    let response: Response | undefined;
    let lastError: unknown;
    // One retry for dropped connections / timeouts; HTTP errors are never retried.
    for (let attempt = 0; attempt < 2 && !response; attempt++) {
      try {
        response = await this.fetchFn(url, {
          headers: { 'X-CMC_PRO_API_KEY': this.options.apiKey, accept: 'application/json' },
          signal: AbortSignal.timeout(this.options.timeoutMs ?? 15_000),
        });
      } catch (error) {
        lastError = error;
      }
    }
    if (!response) {
      throw new CmcError(
        `CoinMarketCap not reachable: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
        0,
        undefined,
        endpoint,
      );
    }

    const text = await response.text();
    let body: { status?: CmcStatus; data?: unknown } | undefined;
    try {
      body = JSON.parse(text);
    } catch {
      body = undefined;
    }
    const status = body?.status;
    const elapsedMs = this.now() - started;
    this.record({
      endpoint,
      params: clean,
      status: response.status,
      creditCount: status?.credit_count ?? 0,
      cached: false,
      elapsedMs,
    });

    const errorCode = status?.error_code;
    if (!response.ok || (errorCode !== undefined && String(errorCode) !== '0')) {
      throw new CmcError(
        status?.error_message || `HTTP ${response.status}: ${text.slice(0, 200)}`,
        response.status,
        errorCode,
        endpoint,
      );
    }

    await this.saveSample(endpoint, clean, response.status, body);
    const ttl = this.options.cacheTtlMs ?? 60_000;
    if (ttl > 0) this.cache.set(url, { expires: started + ttl, body });
    return body as T;
  }

  private record(call: Omit<CmcCall, 'at'>): void {
    this.log.push({ ...call, at: new Date(this.now()).toISOString() });
    if (this.log.length > MAX_LOG) this.log.splice(0, this.log.length - MAX_LOG);
    // Drop expired cache entries now and then so a long-running server doesn't grow.
    if (this.cache.size > 200) {
      const now = this.now();
      for (const [key, entry] of this.cache) if (entry.expires <= now) this.cache.delete(key);
    }
  }

  private async saveSample(
    endpoint: string,
    params: Record<string, string>,
    httpStatus: number,
    body: unknown,
  ): Promise<void> {
    if (!this.options.samplesDir) return;
    const name = endpoint.replace(/^\//, '').replace(/[^a-z0-9]+/gi, '_');
    const file = path.join(this.options.samplesDir, `${name}.json`);
    const sample = {
      request: { method: 'GET', url: `${this.baseUrl}${endpoint}`, params, headers: { 'X-CMC_PRO_API_KEY': '<redacted>' } },
      response: { httpStatus, body },
    };
    try {
      await mkdir(this.options.samplesDir, { recursive: true });
      await writeFile(file, `${JSON.stringify(sample, null, 2)}\n`);
    } catch {
      // Samples are evidence for the README, never a reason to fail a call.
    }
  }
}
