import { describe, expect, it } from 'vitest';
import {
  automaticRetryDelayMs,
  MAX_AUTOMATIC_RETRY_SECONDS,
  ok,
  outcomeOfStatus,
  parseRetryAfter,
  SIGNED_OUT,
  tooManyRequests,
  unavailable,
} from '../api-outcome';

const NOW = Date.parse('2026-12-03T10:00:00Z');

describe('parseRetryAfter', () => {
  it('reads delay-seconds', () => {
    expect(parseRetryAfter('30', NOW)).toBe(30);
    expect(parseRetryAfter(' 0 ', NOW)).toBe(0);
  });

  it('reads an HTTP date as seconds from now, rounded up', () => {
    expect(parseRetryAfter('Thu, 03 Dec 2026 10:00:45 GMT', NOW)).toBe(45);
    expect(parseRetryAfter('Thu, 03 Dec 2026 10:00:00 GMT', NOW - 500)).toBe(1);
  });

  it('reads the obsolete RFC 850 date form too', () => {
    expect(parseRetryAfter('Thursday, 03-Dec-26 10:00:30 GMT', NOW)).toBe(30);
  });

  it('counts a date in the past as now', () => {
    expect(parseRetryAfter('Thu, 03 Dec 2026 09:00:00 GMT', NOW)).toBe(0);
  });

  it.each([
    ['no header', null],
    ['an empty header', ''],
    ['words', 'soon'],
    ['a negative number', '-5'],
    ['a fraction', '1.5'],
    ['a date without its zone', 'Thu, 03 Dec 2026 10:00:45'],
    ['an ISO date', '2026-12-03T10:00:45Z'],
    ['an impossible date', 'Thu, 99 Dec 2026 10:00:45 GMT'],
  ])('returns null for %s', (_label, value) => {
    expect(parseRetryAfter(value, NOW)).toBeNull();
  });
});

describe('outcomeOfStatus', () => {
  it('treats a 401 as signed out', () => {
    expect(outcomeOfStatus(401, null, NOW)).toEqual(SIGNED_OUT);
  });

  it('treats a 503 as unavailable, with its Retry-After', () => {
    expect(outcomeOfStatus(503, '30', NOW)).toEqual(unavailable(30));
  });

  it.each([500, 502, 504, 400, 403, 404])('treats %i as unavailable', (status) => {
    expect(outcomeOfStatus(status, null, NOW)).toEqual(unavailable());
  });

  it('treats a 429 as too many requests, with its Retry-After', () => {
    expect(outcomeOfStatus(429, '2', NOW)).toEqual(tooManyRequests(2));
    expect(outcomeOfStatus(429, '2', NOW)).toMatchObject({
      kind: 'unavailable',
      rateLimited: true,
    });
  });

  it('marks only a 429 as rate limited', () => {
    expect(outcomeOfStatus(503, '30', NOW)).toMatchObject({ rateLimited: false });
  });
});

describe('automaticRetryDelayMs', () => {
  it('waits the full Retry-After', () => {
    expect(automaticRetryDelayMs(unavailable(30))).toBe(30_000);
    expect(automaticRetryDelayMs(unavailable(0))).toBe(0);
  });

  it(`retries by itself up to ${String(MAX_AUTOMATIC_RETRY_SECONDS)} seconds away, and no further`, () => {
    expect(automaticRetryDelayMs(unavailable(MAX_AUTOMATIC_RETRY_SECONDS))).toBe(60_000);
    expect(automaticRetryDelayMs(unavailable(MAX_AUTOMATIC_RETRY_SECONDS + 1))).toBeNull();
  });

  it('waits out a 429 the same way, once', () => {
    expect(automaticRetryDelayMs(tooManyRequests(2))).toBe(2_000);
  });

  it('never guesses a delay when the server gave none', () => {
    expect(automaticRetryDelayMs(unavailable())).toBeNull();
  });

  it('never retries an answer or a refused session', () => {
    expect(automaticRetryDelayMs(ok('user'))).toBeNull();
    expect(automaticRetryDelayMs(SIGNED_OUT)).toBeNull();
  });
});
