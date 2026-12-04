import 'server-only';
import { Ratelimit, type Duration } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';
import type { UpstashConfig } from './env';
import type { BudgetStore } from './shared-budget';

/** Every budget's Redis key is this prefix, a colon and the hashed user ID (shared-budget.ts). */
export const BUDGET_KEY_PREFIX = 'voxsol:portfolio-budget';

export interface BudgetLimits {
  /** Requests a user may make back to back. */
  readonly burst: number;
  /** Requests a minute a user may keep up. */
  readonly perMinute: number;
}

/**
 * A client for the Upstash database, over its REST API. The token goes in
 * the Authorization header, never in the URL. Options that differ from
 * the defaults:
 * - retry: false. One try: a store that fails is answered by the in-memory
 *   budget (shared-budget.ts), so retries would only add waiting.
 * - signal: each HTTP call is aborted after `timeoutMs` and throws a
 *   TimeoutError, so a slow call doesn't run on after the request moved on.
 *   It must be a function: with a plain signal the client turns an abort
 *   into an empty answer instead of an error.
 * - enableAutoPipelining: false. One HTTP call per command, the same path
 *   the tests drive through a stand-in.
 * - enableTelemetry: false. No SDK, runtime or platform headers.
 */
export function connectUpstash(config: UpstashConfig, timeoutMs: number): Redis {
  return new Redis({
    url: config.url,
    token: config.token,
    retry: false,
    signal: () => AbortSignal.timeout(timeoutMs),
    enableAutoPipelining: false,
    enableTelemetry: false,
  });
}

/**
 * The budget as Upstash's own token bucket (@upstash/ratelimit), run as one
 * Lua script in Redis so concurrent requests can't both spend the last
 * token. A bucket holds `burst` tokens and gets one back every
 * 60,000 / perMinute ms: at 10 and 30, ten back to back, then one every 2
 * seconds. Its answer's `reset` is when the next token arrives.
 *
 * The library's own timeout is off (timeout: 0), because on a timeout it
 * answers "allowed" after 5 seconds. shared-budget.ts times the call out
 * itself after half a second and counts the request in memory instead.
 *
 * Its in-memory cache of refused users is off (ephemeralCache: false). It
 * would keep a refused user's reset time and refuse them from memory until
 * then, but it stores whatever Redis answered: one malformed reply leaves a
 * reset time that never passes, so that user would never reach Redis again
 * on this instance. It also never forgets anyone. The in-memory budget,
 * charged before Redis is asked (shared-budget.ts), already bounds a client
 * that keeps retrying: once its own burst is spent, its requests are
 * refused without a Redis call.
 */
export function createUpstashStore(redis: Redis, limits: BudgetLimits): BudgetStore {
  const refillEvery = `${String(60_000 / limits.perMinute)} ms` as Duration;
  const ratelimit = new Ratelimit({
    redis,
    limiter: Ratelimit.tokenBucket(1, refillEvery, limits.burst),
    prefix: BUDGET_KEY_PREFIX,
    timeout: 0,
    ephemeralCache: false,
    analytics: false,
    enableTelemetry: false,
  });
  return async (key) => {
    const result = await ratelimit.limit(key);
    // Unreachable with timeout 0; if a later version answers so anyway, it is no answer.
    if (result.reason === 'timeout') throw new Error('The rate limiter timed out');
    return { allowed: result.success, resetAt: result.reset };
  };
}
