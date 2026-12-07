import { address } from '@solana/kit';
import { describe, expect, it, vi } from 'vitest';
import type { AccessTokenVerifier } from '@/features/auth/server/access-token';
import {
  freshBalancesRead,
  holdingsQuery,
  requestFreshBalances,
  wantsFreshBalances,
} from '../fresh-balances';
import { handlePortfolioRequest } from '../server/portfolio-handler';
import { createRequestBudget } from '../server/request-budget';
import { cachedSources, type PortfolioSources } from '../server/sources';
import { createTtlCache } from '../server/ttl-cache';

const WALLET = address('7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU');
const KEY = 'placeholder-key-0000';

describe('after a send: a fresh read of the balances', () => {
  it('skips a kept answer when asked to refresh, and keeps the new one', async () => {
    const cache = createTtlCache<string>({ freshForMs: 15_000, maxEntries: 10, now: () => 0 });
    const load = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce('before')
      .mockResolvedValueOnce('after');
    await cache('k', load);
    await expect(cache('k', load, { refresh: true })).resolves.toBe('after');
    await expect(cache('k', load)).resolves.toBe('after');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('asks Helius again for that address when the read is fresh', async () => {
    const balances = vi
      .fn<PortfolioSources['balances']>()
      .mockResolvedValue({ lamports: 1n, tokenAccounts: [] });
    const sources = cachedSources(
      { balances, usdPrices: vi.fn(), usdRates: vi.fn() },
      { now: () => 0 },
    );
    await sources.balances(WALLET, KEY);
    await sources.balances(WALLET, KEY);
    expect(balances).toHaveBeenCalledTimes(1);
    await sources.balances(WALLET, KEY, { fresh: true });
    expect(balances).toHaveBeenCalledTimes(2);
  });

  it('remembers in the browser which wallet wants a fresh read, until one arrives', () => {
    expect(wantsFreshBalances(WALLET)).toBe(false);
    requestFreshBalances(WALLET);
    expect(wantsFreshBalances(WALLET)).toBe(true);
    expect(holdingsQuery(WALLET, 'INR', true)).toBe(`address=${WALLET}&currency=INR&fresh=1`);
    freshBalancesRead(WALLET);
    expect(wantsFreshBalances(WALLET)).toBe(false);
    expect(holdingsQuery(WALLET, 'INR', false)).toBe(`address=${WALLET}&currency=INR`);
  });
});

function request(query: string): Request {
  return new Request(`http://localhost:3000/api/portfolio?${query}`, {
    headers: { authorization: 'Bearer eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln' },
  });
}

function deps() {
  const balances = vi
    .fn<PortfolioSources['balances']>()
    .mockResolvedValue({ lamports: 1n, tokenAccounts: [] });
  const verify = vi
    .fn<AccessTokenVerifier>()
    .mockResolvedValue({ ok: true, userId: 'did:privy:x', sessionId: 's' });
  return {
    balances,
    deps: {
      env: {
        NEXT_PUBLIC_PRIVY_APP_ID: 'cmx5lad1k011p0gl5c9nqdy0i',
        HELIUS_API_KEY: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      },
      verifierFor: () => verify,
      sources: { balances, usdPrices: vi.fn(), usdRates: vi.fn() },
      budget: createRequestBudget({ burst: 10, perMinute: 30 }),
      log: vi.fn(),
    },
  };
}

describe('GET /api/portfolio with fresh=1', () => {
  it('passes the fresh read to the balances', async () => {
    const { deps: d, balances } = deps();
    const response = await handlePortfolioRequest(
      request(`address=${WALLET}&currency=USD&fresh=1`),
      d,
    );
    expect(response.status).toBe(200);
    expect(balances).toHaveBeenCalledWith(WALLET, expect.any(String), { fresh: true });
  });

  it('reads the cache as before without it', async () => {
    const { deps: d, balances } = deps();
    await handlePortfolioRequest(request(`address=${WALLET}&currency=USD`), d);
    expect(balances).toHaveBeenCalledWith(WALLET, expect.any(String));
  });

  it.each(['fresh=0', 'fresh=true', 'fresh=1&fresh=1'])('answers 400 for %s', async (extra) => {
    const { deps: d, balances } = deps();
    const response = await handlePortfolioRequest(
      request(`address=${WALLET}&currency=USD&${extra}`),
      d,
    );
    expect(response.status).toBe(400);
    expect(balances).not.toHaveBeenCalled();
  });
});
