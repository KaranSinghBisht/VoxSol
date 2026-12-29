import type { Clock } from './clock';
import { JupiterError } from './errors';

/**
 * Jupiter's Free plan allows 1 request a second (60 a minute) per
 * organisation, counted over a 60-second sliding window. Swap, Price and
 * Tokens calls share that one bucket; /swap/v2/execute has its own (50 a
 * second on Free) and is not limited here. Checked on 7 Dec 2026 at
 * https://developers.jup.ag/docs/portal/rate-limits.md
 */
export const FREE_PLAN_INTERVAL_MS = 1000;

/** A caller waits at most this long for a slot before getting 'rate_limited'. */
export const DEFAULT_MAX_WAIT_MS = 2000;

/** Jupiter's own suggestion when a 429 names no time. */
export const DEFAULT_BACKOFF_MS = 1000;

/** The window is 60 seconds, so no wait it asks for can be longer. */
export const MAX_BACKOFF_MS = 60_000;

/**
 * Spaces requests out so the shared key stays under its limit. Share one
 * limiter across every call that uses the same key (Price V3 included), in
 * this server instance. Instances don't share it: a 429 is the backstop.
 */
export interface RateLimiter {
  /**
   * Waits for the next free slot. Throws JupiterError('rate_limited', with
   * retryAtMs) instead of waiting longer than the limiter's maximum.
   */
  acquire(): Promise<void>;
  /** Holds every caller until `atMs`, those already waiting too, as a 429 or an exhausted window asks. */
  pauseUntil(atMs: number): void;
}

export interface RateLimiterOptions {
  readonly clock: Clock;
  readonly intervalMs?: number;
  readonly maxWaitMs?: number;
}

export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  const { clock } = options;
  const intervalMs = options.intervalMs ?? FREE_PLAN_INTERVAL_MS;
  const maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  let nextFreeAtMs = 0;
  let pausedUntilMs = 0;
  return {
    async acquire() {
      const giveUpAtMs = clock.now() + maxWaitMs;
      let startAtMs: number;
      do {
        const now = clock.now();
        startAtMs = Math.max(now, nextFreeAtMs, pausedUntilMs);
        if (startAtMs > giveUpAtMs) {
          throw new JupiterError('rate_limited', { detail: 'local limiter', retryAtMs: startAtMs });
        }
        // Reserved before waiting, so concurrent callers queue one interval apart.
        nextFreeAtMs = startAtMs + intervalMs;
        if (startAtMs > now) await clock.sleep(startAtMs - now);
        // A pause that came during the wait outlasts this slot: queue again.
      } while (pausedUntilMs > startAtMs);
    },
    pauseUntil(atMs: number) {
      if (Number.isFinite(atMs)) pausedUntilMs = Math.max(pausedUntilMs, atMs);
    },
  };
}

const DELTA_SECONDS = /^\d{1,6}$/;
const UNIX_SECONDS = /^\d{1,12}$/;

/**
 * When a rate-limited caller may try again, in epoch milliseconds, from a
 * 429's headers: `Retry-After` (seconds or an HTTP date) if present, else
 * Jupiter's `x-ratelimit-reset` (the Unix second when a slot frees), else
 * one second. Always between now and 60 seconds from now.
 */
export function retryAtFromHeaders(
  headers: { get(name: string): string | null },
  nowMs: number,
): number {
  const atMs = retryAfterMs(headers.get('retry-after'), nowMs) ?? resetMs(headers);
  const fallback = nowMs + DEFAULT_BACKOFF_MS;
  return Math.min(Math.max(atMs ?? fallback, nowMs), nowMs + MAX_BACKOFF_MS);
}

function retryAfterMs(value: string | null, nowMs: number): number | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (DELTA_SECONDS.test(trimmed)) return nowMs + Number(trimmed) * 1000;
  const date = Date.parse(trimmed);
  return Number.isFinite(date) ? date : null;
}

/** `x-ratelimit-reset`, the Unix second at which one slot frees, in milliseconds. */
export function resetMs(headers: { get(name: string): string | null }): number | null {
  const value = headers.get('x-ratelimit-reset')?.trim();
  return value !== undefined && UNIX_SECONDS.test(value) ? Number(value) * 1000 : null;
}

/**
 * True when a successful answer says the window is used up
 * (`x-ratelimit-remaining` is signed, so it can be below zero).
 */
export function windowExhausted(headers: { get(name: string): string | null }): boolean {
  const value = headers.get('x-ratelimit-remaining')?.trim();
  return value !== undefined && /^-?\d{1,9}$/.test(value) && Number(value) <= 0;
}

/**
 * When a successful answer says the window is used up: until its
 * `x-ratelimit-reset`, held between now and 60 seconds from now like a 429's
 * wait, so a bogus header can't stall every caller. Null when the window
 * isn't used up or names no reset.
 */
export function exhaustedUntil(
  headers: { get(name: string): string | null },
  nowMs: number,
): number | null {
  const reset = windowExhausted(headers) ? resetMs(headers) : null;
  return reset === null ? null : Math.min(Math.max(reset, nowMs), nowMs + MAX_BACKOFF_MS);
}
