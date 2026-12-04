import { describe, expect, it, vi } from 'vitest';
import { fetchUsdPrices } from '../server/jupiter';
import type { Fetch } from '../server/upstream';
import { TOKENS } from '../tokens';
import { upstreamFailure as failure, urlOf } from './upstream-helpers';

const KEY = 'jup-test-key-0123456789';
const MINTS = [TOKENS.SOL.mint, TOKENS.USDC.mint, TOKENS.USDT.mint];

function entry(usdPrice: unknown, priceChange24h?: unknown) {
  return { usdPrice, priceChange24h, decimals: 9, liquidity: 1e9, blockId: 1, createdAt: 'x' };
}

function answering(body: unknown) {
  return vi.fn<Fetch>(() => Promise.resolve(Response.json(body)));
}

describe('fetchUsdPrices', () => {
  it('reads each price and its 24-hour change', async () => {
    const fetchImpl = answering({
      [TOKENS.SOL.mint]: entry(201.5, -2.25),
      [TOKENS.USDC.mint]: entry(0.9999, 0.01),
      [TOKENS.USDT.mint]: entry(1.0001),
    });
    const prices = await fetchUsdPrices(MINTS, { apiKey: KEY, fetch: fetchImpl });
    expect([...prices]).toEqual([
      [TOKENS.SOL.mint, { usdPrice: 201.5, change24hPct: -2.25 }],
      [TOKENS.USDC.mint, { usdPrice: 0.9999, change24hPct: 0.01 }],
      [TOKENS.USDT.mint, { usdPrice: 1.0001, change24hPct: null }],
    ]);
  });

  it('asks Price V3 for all the mints at once, with the key in a header', async () => {
    const fetchImpl = answering({});
    await fetchUsdPrices(MINTS, { apiKey: KEY, fetch: fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(urlOf(url)).toBe(`https://api.jup.ag/price/v3?ids=${MINTS.join('%2C')}`);
    expect(init?.headers).toEqual({ 'x-api-key': KEY });
    expect(urlOf(url)).not.toContain(KEY);
  });

  it('leaves out a mint Jupiter has no price for, whether absent or null', async () => {
    const fetchImpl = answering({ [TOKENS.SOL.mint]: entry(200), [TOKENS.USDC.mint]: null });
    const prices = await fetchUsdPrices(MINTS, { apiKey: KEY, fetch: fetchImpl });
    expect([...prices.keys()]).toEqual([TOKENS.SOL.mint]);
  });

  it('ignores a mint it did not ask for', async () => {
    const fetchImpl = answering({ [TOKENS.SOL.mint]: entry(200), other: entry(5) });
    const prices = await fetchUsdPrices([TOKENS.SOL.mint], { apiKey: KEY, fetch: fetchImpl });
    expect([...prices.keys()]).toEqual([TOKENS.SOL.mint]);
  });

  it.each([
    ['a price that is a string', entry('200')],
    ['a price of zero', entry(0)],
    ['a negative price', entry(-1)],
    ['a change that is a string', entry(200, '1.5')],
    ['an entry that is not an object', 200],
  ])('fails on %s, since the API has changed', async (_label, value) => {
    const fetchImpl = answering({ [TOKENS.SOL.mint]: value });
    const error = await failure(fetchUsdPrices(MINTS, { apiKey: KEY, fetch: fetchImpl }));
    expect(error.failure).toBe('shape');
  });

  it("fails on a provider-named key without putting that name in the error (the audit's fixture)", async () => {
    const fetchImpl = answering({
      [TOKENS.SOL.mint]: entry(200),
      example_provider_message: { message: 'provider-private-text' },
    });
    const error = await failure(fetchUsdPrices(MINTS, { apiKey: KEY, fetch: fetchImpl }));
    expect(error.message).toBe('jupiter shape: *.* (depth 2): invalid_type');
    for (const part of ['example_provider_message', 'provider-private-text', TOKENS.SOL.mint]) {
      expect(String(error.stack)).not.toContain(part);
    }
  });

  it('never names the mint whose entry is malformed, since a key comes from the response', async () => {
    const fetchImpl = answering({ [TOKENS.SOL.mint]: entry('200') });
    const error = await failure(fetchUsdPrices(MINTS, { apiKey: KEY, fetch: fetchImpl }));
    expect(error.message).toBe('jupiter shape: *.* (depth 2): invalid_type');
  });

  it('fails on a body that is not an object of prices', async () => {
    const error = await failure(fetchUsdPrices(MINTS, { apiKey: KEY, fetch: answering([]) }));
    expect(error.failure).toBe('shape');
  });

  it('reports an HTTP error by its status', async () => {
    const fetchImpl = vi.fn<Fetch>(() =>
      Promise.resolve(new Response('slow down', { status: 429 })),
    );
    const error = await failure(fetchUsdPrices(MINTS, { apiKey: KEY, fetch: fetchImpl }));
    expect(error.message).toBe('jupiter status: HTTP 429');
  });

  it('takes 1 to 50 mints', async () => {
    const fetchImpl = answering({});
    await expect(fetchUsdPrices([], { apiKey: KEY, fetch: fetchImpl })).rejects.toThrow(RangeError);
    const tooMany = Array.from({ length: 51 }, () => TOKENS.SOL.mint);
    await expect(fetchUsdPrices(tooMany, { apiKey: KEY, fetch: fetchImpl })).rejects.toThrow(
      RangeError,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
