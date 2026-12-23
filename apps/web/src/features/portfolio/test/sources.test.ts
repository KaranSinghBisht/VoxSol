import { address } from '@solana/kit';
import { describe, expect, it, vi } from 'vitest';
import type { UsdPrices, UserBalances } from '../holdings';
import {
  BALANCES_FRESH_MS,
  cachedSources,
  PRICES_FRESH_MS,
  type PortfolioSources,
} from '../server/sources';
import { UpstreamError } from '../server/upstream';
import { TOKENS } from '../tokens';

const WALLET = address('7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU');
const OTHER_WALLET = address('9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM');
const KEY = 'placeholder-key-0000';
const MINTS = [TOKENS.SOL.mint, TOKENS.USDC.mint, TOKENS.USDT.mint];

const BALANCES: UserBalances = { wallet: { lamports: 5n, tokenAccounts: [] }, allowance: null };
/** Jupiter has no USDT price in this answer. */
const PRICES: UsdPrices = new Map([
  [TOKENS.SOL.mint, { usdPrice: 200, change24hPct: 1 }],
  [TOKENS.USDC.mint, { usdPrice: 1, change24hPct: 0 }],
]);

function clock() {
  let now = 0;
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

function upstream() {
  return {
    balances: vi.fn<PortfolioSources['balances']>().mockResolvedValue(BALANCES),
    usdPrices: vi.fn<PortfolioSources['usdPrices']>().mockResolvedValue(PRICES),
    usdRates: vi
      .fn<PortfolioSources['usdRates']>()
      .mockResolvedValue({ date: '2026-12-02', rates: {} }),
  };
}

describe('cachedSources: balances', () => {
  it("reuses an address's balances for 15 seconds, then asks Helius again", async () => {
    const time = clock();
    const raw = upstream();
    const sources = cachedSources(raw, { now: time.now });
    await sources.balances(WALLET, KEY);
    time.advance(BALANCES_FRESH_MS - 1);
    await sources.balances(WALLET, KEY);
    expect(raw.balances).toHaveBeenCalledTimes(1);
    time.advance(1);
    await sources.balances(WALLET, KEY);
    expect(raw.balances).toHaveBeenCalledTimes(2);
  });

  it('stamps balances with when they were read, and a reused answer keeps that time', async () => {
    const time = clock();
    time.advance(1_000);
    const sources = cachedSources(upstream(), { now: time.now });
    expect(await sources.balances(WALLET, KEY)).toEqual({ ...BALANCES, fetchedAt: 1_000 });
    time.advance(BALANCES_FRESH_MS - 1);
    // Reused 15 seconds later: still read at 1,000, so the screen can't call it fresh.
    expect((await sources.balances(WALLET, KEY)).fetchedAt).toBe(1_000);
    time.advance(1);
    expect((await sources.balances(WALLET, KEY)).fetchedAt).toBe(1_000 + BALANCES_FRESH_MS);
  });

  it('keeps no balances whose allowance could not be read: the next refresh looks again', async () => {
    const raw = upstream();
    raw.balances.mockResolvedValueOnce({ ...BALANCES, allowance: 'unavailable' });
    const sources = cachedSources(raw, { now: clock().now });
    expect((await sources.balances(WALLET, KEY)).allowance).toBe('unavailable');
    expect((await sources.balances(WALLET, KEY)).allowance).toBeNull();
    expect((await sources.balances(WALLET, KEY)).allowance).toBeNull();
    expect(raw.balances).toHaveBeenCalledTimes(2);
  });

  it('keeps each address apart', async () => {
    const raw = upstream();
    const sources = cachedSources(raw, { now: clock().now });
    await Promise.all([sources.balances(WALLET, KEY), sources.balances(OTHER_WALLET, KEY)]);
    expect(raw.balances).toHaveBeenCalledTimes(2);
  });
});

describe('cachedSources: prices', () => {
  it("asks Jupiter once for every mint, and keeps each mint's price for 30 seconds", async () => {
    const time = clock();
    const raw = upstream();
    const sources = cachedSources(raw, { now: time.now });
    await expect(sources.usdPrices(MINTS, KEY)).resolves.toEqual(PRICES);
    expect(raw.usdPrices).toHaveBeenCalledWith(MINTS, KEY);

    time.advance(PRICES_FRESH_MS - 1);
    await expect(sources.usdPrices(MINTS, KEY)).resolves.toEqual(PRICES);
    expect(raw.usdPrices).toHaveBeenCalledTimes(1);
    time.advance(1);
    await sources.usdPrices(MINTS, KEY);
    expect(raw.usdPrices).toHaveBeenCalledTimes(2);
  });

  it('shares one Jupiter call between requests that arrive together', async () => {
    const raw = upstream();
    const sources = cachedSources(raw, { now: clock().now });
    await Promise.all([sources.usdPrices(MINTS, KEY), sources.usdPrices(MINTS, KEY)]);
    expect(raw.usdPrices).toHaveBeenCalledTimes(1);
  });

  it('answers a mint already cached without calling Jupiter', async () => {
    const raw = upstream();
    const sources = cachedSources(raw, { now: clock().now });
    await sources.usdPrices(MINTS, KEY);
    await expect(sources.usdPrices([TOKENS.SOL.mint], KEY)).resolves.toEqual(
      new Map([[TOKENS.SOL.mint, { usdPrice: 200, change24hPct: 1 }]]),
    );
    expect(raw.usdPrices).toHaveBeenCalledTimes(1);
  });

  it('keeps no failure: the next request asks Jupiter again', async () => {
    const raw = upstream();
    raw.usdPrices.mockRejectedValueOnce(new UpstreamError('jupiter', 'status', 'HTTP 503'));
    const sources = cachedSources(raw, { now: clock().now });
    await expect(sources.usdPrices(MINTS, KEY)).rejects.toBeInstanceOf(UpstreamError);
    await expect(sources.usdPrices(MINTS, KEY)).resolves.toEqual(PRICES);
    expect(raw.usdPrices).toHaveBeenCalledTimes(2);
  });
});
