import 'server-only';
import * as z from 'zod';
import { fetchJson, parseShape, UpstreamError, type Fetch } from './upstream';

/** The European Central Bank's reference rates, through Frankfurter. No key. */
const FRANKFURTER_LATEST = 'https://api.frankfurter.dev/v1/latest?base=USD';

/** The ECB publishes once a working day, so an hour-old table is current. */
const FRESH_FOR_MS = 60 * 60 * 1000;
/** If a refresh fails, a table up to 72 hours old (a long weekend) still serves. */
const STALE_LIMIT_MS = 72 * 60 * 60 * 1000;
/** After a failed refresh, wait a minute before calling again, even when nothing is cached, so an outage doesn't add a timeout to every request. */
const RETRY_PAUSE_MS = 60 * 1000;

const RatesResponse = z.object({
  base: z.literal('USD'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  rates: z.record(z.string(), z.number().positive()),
});

export interface UsdRates {
  /** The ECB's reference date, YYYY-MM-DD. */
  readonly date: string;
  /** Units of each currency per US dollar. USD itself isn't listed. */
  readonly rates: Readonly<Record<string, number>>;
}

export interface UsdRatesSourceOptions {
  readonly fetch?: Fetch;
  /** The clock, in milliseconds. Tests move it. */
  readonly now?: () => number;
}

interface CachedRates {
  readonly rates: UsdRates;
  readonly fetchedAt: number;
}

/**
 * USD exchange rates, cached in memory: fresh for an hour, then refetched.
 * Concurrent requests share one refetch. When a refetch fails, the last table
 * serves while it is under 72 hours old; past that, the call fails. With
 * nothing cached, the next minute fails at once instead of waiting out
 * another timeout.
 */
export function createUsdRatesSource(options: UsdRatesSourceOptions = {}): () => Promise<UsdRates> {
  const now = options.now ?? Date.now;
  let cached: CachedRates | null = null;
  let failedAt = Number.NEGATIVE_INFINITY;
  let pending: Promise<UsdRates> | null = null;

  const refresh = async (): Promise<UsdRates> => {
    const body = await fetchJson('frankfurter', new URL(FRANKFURTER_LATEST), {}, options.fetch);
    const { date, rates } = parseShape('frankfurter', RatesResponse, body);
    cached = { rates: { date, rates }, fetchedAt: now() };
    return cached.rates;
  };

  return async () => {
    const age = cached === null ? Number.POSITIVE_INFINITY : now() - cached.fetchedAt;
    if (cached !== null && age < FRESH_FOR_MS) return cached.rates;
    const fallback = cached !== null && age < STALE_LIMIT_MS ? cached.rates : null;
    if (now() - failedAt < RETRY_PAUSE_MS) {
      if (fallback !== null) return fallback;
      throw new UpstreamError('frankfurter', 'timeout', 'retry paused');
    }

    pending ??= refresh().finally(() => {
      pending = null;
    });
    try {
      return await pending;
    } catch (error) {
      if (!(error instanceof UpstreamError)) throw error;
      failedAt = now();
      if (fallback === null) throw error;
      return fallback;
    }
  };
}

/** The server instance's one cache. */
export const getUsdRates = createUsdRatesSource();
