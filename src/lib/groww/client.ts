import { GROWW_BASE, clearToken, getAccessToken } from "./auth";

/**
 * Token-bucket limiter. Groww's live-data group allows 10 req/s and 300/min;
 * we deliberately sit under both so a burst never trips a 429.
 */
class RateLimiter {
  private perSecond: number[] = [];
  private perMinute: number[] = [];

  constructor(
    private readonly maxPerSecond: number,
    private readonly maxPerMinute: number,
  ) {}

  private prune(now: number): void {
    this.perSecond = this.perSecond.filter((t) => now - t < 1000);
    this.perMinute = this.perMinute.filter((t) => now - t < 60_000);
  }

  async acquire(): Promise<void> {
    for (;;) {
      const now = Date.now();
      this.prune(now);

      if (
        this.perSecond.length < this.maxPerSecond &&
        this.perMinute.length < this.maxPerMinute
      ) {
        this.perSecond.push(now);
        this.perMinute.push(now);
        return;
      }

      const waits: number[] = [];
      if (this.perSecond.length >= this.maxPerSecond) {
        waits.push(1000 - (now - this.perSecond[0]));
      }
      if (this.perMinute.length >= this.maxPerMinute) {
        waits.push(60_000 - (now - this.perMinute[0]));
      }
      const wait = Math.max(25, Math.min(...waits));
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

/**
 * Groww documents 10/s and 300/min for live data but says nothing about the
 * historical endpoints, and a full watchlist sweep provoked 429s well under
 * the live-data ceiling. Historical therefore gets its own, tighter budget,
 * and each group is limited separately so a slow candle sweep cannot starve
 * the price refresh.
 */
const liveLimiter = new RateLimiter(8, 240);
const historicalLimiter = new RateLimiter(3, 90);
const otherLimiter = new RateLimiter(8, 240);

function limiterFor(path: string): RateLimiter {
  if (path.startsWith("/v1/historical")) return historicalLimiter;
  if (path.startsWith("/v1/live-data")) return liveLimiter;
  return otherLimiter;
}

export class GrowwApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "GrowwApiError";
  }
}

interface GrowwEnvelope<T> {
  status?: string;
  payload?: T;
  error?: { code?: string; message?: string; metadata?: unknown };
}

/**
 * GET a Groww REST endpoint and unwrap its `payload`.
 * Retries once on 401 (stale token) and backs off on 429/5xx.
 */
export async function growwGet<T>(
  path: string,
  params: Record<string, string | number>,
  opts: { retries?: number; timeoutMs?: number } = {},
): Promise<T> {
  const retries = opts.retries ?? 4;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const limiter = limiterFor(path);

  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) search.set(k, String(v));
  const url = `${GROWW_BASE}${path}?${search.toString()}`;

  let lastErr: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    await limiter.acquire();

    const token = await getAccessToken();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          "X-API-VERSION": "1.0",
        },
        signal: controller.signal,
        cache: "no-store",
      });

      const text = await res.text();

      // 401 means the token is stale — drop it and let the retry mint a new
      // one. 403 means the token is fine but the account may not reach this
      // endpoint, so retrying only burns rate limit.
      if (res.status === 401) {
        clearToken();
        lastErr = new GrowwApiError(
          `Unauthorised (HTTP 401). The access token may have expired at 06:00 IST, or today's key needs approval on Groww. ${text.slice(0, 200)}`,
          401,
        );
        if (attempt < retries) continue;
        throw lastErr;
      }

      if (res.status === 403) {
        const marketData = path.startsWith("/v1/live-data") ||
          path.startsWith("/v1/historical");
        throw new GrowwApiError(
          marketData
            ? "Groww refused this market-data request (HTTP 403). Your credentials are valid — trading and portfolio endpoints work — but live quotes and historical candles need the paid Groww API plan. The free tier covers orders and portfolio only."
            : `Forbidden (HTTP 403): ${text.slice(0, 200)}`,
          403,
        );
      }

      if (res.status === 429 || res.status >= 500) {
        lastErr = new GrowwApiError(
          res.status === 429
            ? `Groww rate limit reached for ${path}. The scan backs off and retries; if this keeps happening, raise "Full scan every" in Settings or shorten the watchlist.`
            : `Groww temporary failure (HTTP ${res.status}): ${text.slice(0, 200)}`,
          res.status,
        );

        if (attempt < retries) {
          // Honour Retry-After when Groww sends it, otherwise back off
          // exponentially. 429 waits longer than a 5xx because the budget
          // needs time to refill.
          const retryAfter = Number(res.headers.get("retry-after"));
          const base = res.status === 429 ? 1500 : 500;
          const wait = Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 30_000)
            : base * 2 ** attempt;
          await new Promise((r) => setTimeout(r, wait));
          continue;
        }
        throw lastErr;
      }

      let parsed: GrowwEnvelope<T>;
      try {
        parsed = JSON.parse(text) as GrowwEnvelope<T>;
      } catch {
        throw new GrowwApiError(
          `Non-JSON response from ${path}: ${text.slice(0, 200)}`,
          res.status,
        );
      }

      if (!res.ok || parsed.status === "FAILURE" || parsed.error) {
        throw new GrowwApiError(
          parsed.error?.message ?? `Request to ${path} failed`,
          res.status,
          parsed.error?.code,
        );
      }

      if (parsed.payload === undefined) {
        throw new GrowwApiError(`Empty payload from ${path}`, res.status);
      }

      return parsed.payload;
    } catch (err) {
      lastErr = err;
      const aborted = err instanceof Error && err.name === "AbortError";
      const retryable = aborted || !(err instanceof GrowwApiError);
      if (attempt < retries && retryable) {
        await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error(`Request to ${path} failed`);
}

/** Run tasks with bounded concurrency, preserving input order in the result. */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  const workers = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    async () => {
      for (;;) {
        const index = cursor++;
        if (index >= items.length) return;
        results[index] = await fn(items[index], index);
      }
    },
  );

  await Promise.all(workers);
  return results;
}
