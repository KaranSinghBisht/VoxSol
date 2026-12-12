import { describe, expect, it, vi } from 'vitest';
import { createUsdRatesSource } from '../server/fx';
import { UpstreamError, type Fetch } from '../server/upstream';
import { urlOf } from './upstream-helpers';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

function table(date: string, inr: number) {
  return { amount: 1, base: 'USD', date, rates: { EUR: 0.92, INR: inr } };
}

/** A clock the test moves by hand. */
function clock(start = 1_000_000) {
  let now = start;
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

/** Answers each call with the next item: a JSON body, or an Error to throw. */
function frankfurter(...answers: unknown[]) {
  const queue = [...answers];
  return vi.fn<Fetch>(() => {
    const next = queue.shift();
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(Response.json(next));
  });
}

const DOWN = new TypeError('fetch failed');

describe('createUsdRatesSource', () => {
  it('fetches the USD table from Frankfurter', async () => {
    const fetchImpl = frankfurter(table('2026-12-02', 90));
    const rates = createUsdRatesSource({ fetch: fetchImpl, now: clock().now });
    await expect(rates()).resolves.toEqual({
      date: '2026-12-02',
      rates: { EUR: 0.92, INR: 90 },
    });
    expect(urlOf(fetchImpl.mock.calls[0]?.[0])).toBe(
      'https://api.frankfurter.dev/v1/latest?base=USD',
    );
  });

  it('serves the cached table for an hour, then fetches again', async () => {
    const time = clock();
    const fetchImpl = frankfurter(table('2026-12-02', 90), table('2026-12-03', 91));
    const rates = createUsdRatesSource({ fetch: fetchImpl, now: time.now });
    await rates();
    time.advance(HOUR - 1);
    expect((await rates()).rates.INR).toBe(90);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    time.advance(1);
    expect((await rates()).rates.INR).toBe(91);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('shares one fetch between requests that arrive together', async () => {
    const fetchImpl = frankfurter(table('2026-12-02', 90));
    const rates = createUsdRatesSource({ fetch: fetchImpl, now: clock().now });
    const [first, second] = await Promise.all([rates(), rates()]);
    expect(first).toBe(second);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('fails when the first fetch fails, with nothing cached', async () => {
    const rates = createUsdRatesSource({ fetch: frankfurter(DOWN), now: clock().now });
    await expect(rates()).rejects.toBeInstanceOf(UpstreamError);
  });

  it('pauses a minute after a cold-start timeout, then tries once', async () => {
    const time = clock();
    const timeout = new Error('The operation was aborted due to timeout');
    timeout.name = 'TimeoutError';
    const fetchImpl = frankfurter(timeout, table('2026-12-03', 91));
    const rates = createUsdRatesSource({ fetch: fetchImpl, now: time.now });
    await expect(rates()).rejects.toMatchObject({ source: 'frankfurter', failure: 'timeout' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    time.advance(MINUTE - 1);
    await expect(rates()).rejects.toMatchObject({ failure: 'timeout' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    time.advance(1);
    expect((await rates()).rates.INR).toBe(91);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('serves a stale table when a refresh fails, then pauses retries for a minute', async () => {
    const time = clock();
    const fetchImpl = frankfurter(table('2026-12-02', 90), DOWN, table('2026-12-03', 91));
    const rates = createUsdRatesSource({ fetch: fetchImpl, now: time.now });
    await rates();
    time.advance(2 * HOUR);
    expect((await rates()).rates.INR).toBe(90);
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    time.advance(MINUTE - 1);
    expect((await rates()).rates.INR).toBe(90);
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    time.advance(1);
    expect((await rates()).rates.INR).toBe(91);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('stops serving a table once it is 72 hours old', async () => {
    const time = clock();
    const fetchImpl = frankfurter(table('2026-12-02', 90), DOWN, DOWN);
    const rates = createUsdRatesSource({ fetch: fetchImpl, now: time.now });
    await rates();
    time.advance(72 * HOUR - 1);
    expect((await rates()).rates.INR).toBe(90);
    time.advance(MINUTE);
    await expect(rates()).rejects.toBeInstanceOf(UpstreamError);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['another base currency', { ...table('2026-12-02', 90), base: 'EUR' }],
    ['a malformed date', { ...table('2026-12-02', 90), date: '02/12/2026' }],
    ['a rate that is not positive', { ...table('2026-12-02', 90), rates: { INR: 0 } }],
    ['no rates', { amount: 1, base: 'USD', date: '2026-12-02' }],
  ])('refuses a table with %s', async (_label, body) => {
    const rates = createUsdRatesSource({ fetch: frankfurter(body), now: clock().now });
    const error: unknown = await rates().then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(UpstreamError);
    expect(error).toMatchObject({ source: 'frankfurter', failure: 'shape' });
  });
});
