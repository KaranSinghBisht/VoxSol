import { describe, expect, it } from 'vitest';
import { JupiterError } from '../../src/jupiter/errors';
import {
  createRateLimiter,
  retryAtFromHeaders,
  windowExhausted,
} from '../../src/jupiter/rate-limit';
import { ManualClock, flush } from './helpers';

function headers(values: Record<string, string>): { get(name: string): string | null } {
  return { get: (name) => values[name] ?? null };
}

describe('createRateLimiter', () => {
  it('lets the first request through at once and spaces the next ones a second apart', async () => {
    const clock = new ManualClock();
    const limiter = createRateLimiter({ clock });
    const started: number[] = [];
    const run = async (): Promise<void> => {
      await limiter.acquire();
      started.push(clock.now());
    };
    const start = clock.now();
    const all = Promise.all([run(), run(), run()]);
    await flush();
    expect(started).toEqual([start]);
    clock.advance(1000);
    await flush();
    clock.advance(1000);
    await all;
    expect(started).toEqual([start, start + 1000, start + 2000]);
  });

  it('refuses a caller who would wait longer than the maximum, without taking a slot', async () => {
    const clock = new ManualClock();
    const limiter = createRateLimiter({ clock, maxWaitMs: 1500 });
    await limiter.acquire();
    const waiting = limiter.acquire();
    let refused: unknown;
    try {
      await limiter.acquire();
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(JupiterError);
    expect((refused as JupiterError).code).toBe('rate_limited');
    expect((refused as JupiterError).retryAtMs).toBe(clock.now() + 2000);
    clock.advance(1000);
    await waiting;
    // Had the refused caller taken the slot at +2 s, this one would start at +3 s, not +2 s.
    let startedAt = 0;
    const next = limiter.acquire().then(() => {
      startedAt = clock.now();
    });
    clock.advance(999);
    await flush();
    expect(startedAt).toBe(0);
    clock.advance(1);
    await next;
    expect(startedAt).toBe(clock.now());
    expect(clock.pendingTimers).toBe(0);
  });

  it('holds everyone until a pause ends', async () => {
    const clock = new ManualClock();
    const limiter = createRateLimiter({ clock, maxWaitMs: 5000 });
    limiter.pauseUntil(clock.now() + 3000);
    let done = false;
    const waiting = limiter.acquire().then(() => {
      done = true;
    });
    clock.advance(2999);
    await flush();
    expect(done).toBe(false);
    clock.advance(1);
    await waiting;
    expect(done).toBe(true);
  });

  it('never shortens a pause it already has', async () => {
    const clock = new ManualClock();
    const limiter = createRateLimiter({ clock, maxWaitMs: 1000 });
    limiter.pauseUntil(clock.now() + 3000);
    limiter.pauseUntil(clock.now() + 500);
    await expect(limiter.acquire()).rejects.toMatchObject({ retryAtMs: clock.now() + 3000 });
  });

  it('holds the callers already waiting when a pause comes, still a second apart', async () => {
    const clock = new ManualClock();
    const limiter = createRateLimiter({ clock, maxWaitMs: 10_000 });
    const start = clock.now();
    const started: number[] = [];
    const run = async (): Promise<void> => {
      await limiter.acquire();
      started.push(clock.now() - start);
    };
    const all = Promise.all([run(), run(), run()]);
    await flush();
    // The first call was answered with a 429 that asks for four seconds.
    limiter.pauseUntil(start + 4000);
    for (let second = 0; second < 6; second += 1) {
      clock.advance(1000);
      await flush();
    }
    await all;
    expect(started).toEqual([0, 4000, 5000]);
  });

  it('refuses a waiting caller when the pause outlasts the longest wait', async () => {
    const clock = new ManualClock();
    const limiter = createRateLimiter({ clock, maxWaitMs: 1500 });
    const start = clock.now();
    await limiter.acquire();
    const waiting = limiter.acquire();
    limiter.pauseUntil(start + 30_000);
    const refused = expect(waiting).rejects.toMatchObject({
      code: 'rate_limited',
      retryAtMs: start + 30_000,
    });
    clock.advance(1000);
    await refused;
    expect(clock.pendingTimers).toBe(0);
  });
});

describe('retryAtFromHeaders', () => {
  const now = Date.UTC(2026, 11, 7, 6, 0, 0);

  it('reads Retry-After in seconds', () => {
    expect(retryAtFromHeaders(headers({ 'retry-after': '3' }), now)).toBe(now + 3000);
  });

  it('reads Retry-After as an HTTP date', () => {
    const date = new Date(now + 4000).toUTCString();
    expect(retryAtFromHeaders(headers({ 'retry-after': date }), now)).toBe(now + 4000);
  });

  it("falls back to Jupiter's x-ratelimit-reset, a Unix second", () => {
    const reset = String(now / 1000 + 7);
    expect(retryAtFromHeaders(headers({ 'x-ratelimit-reset': reset }), now)).toBe(now + 7000);
  });

  it('waits one second when neither is there, and never more than the 60-second window', () => {
    expect(retryAtFromHeaders(headers({}), now)).toBe(now + 1000);
    expect(retryAtFromHeaders(headers({ 'retry-after': '3600' }), now)).toBe(now + 60_000);
    expect(retryAtFromHeaders(headers({ 'retry-after': 'soon' }), now)).toBe(now + 1000);
  });

  it('never names a time in the past', () => {
    expect(retryAtFromHeaders(headers({ 'x-ratelimit-reset': '1' }), now)).toBe(now);
  });
});

describe('windowExhausted', () => {
  it('is true at zero or below, since the header is signed', () => {
    expect(windowExhausted(headers({ 'x-ratelimit-remaining': '0' }))).toBe(true);
    expect(windowExhausted(headers({ 'x-ratelimit-remaining': '-3' }))).toBe(true);
    expect(windowExhausted(headers({ 'x-ratelimit-remaining': '12' }))).toBe(false);
    expect(windowExhausted(headers({}))).toBe(false);
  });
});
