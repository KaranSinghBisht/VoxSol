import { address } from '@solana/kit';
import { describe, expect, it, vi } from 'vitest';
import type { AccessTokenVerifier } from '@/features/auth/server/access-token';
import { holdingsQuery } from '../fresh-balances';
import type { UserBalances } from '../holdings';
import { handlePortfolioRequest } from '../server/portfolio-handler';
import { createRequestBudget } from '../server/request-budget';
import { cachedSources, type PortfolioSources } from '../server/sources';
import { createTtlCache } from '../server/ttl-cache';
import type { WalletLookup } from '../server/verified-wallet';

const WALLET = address('7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU');
const KEY = 'placeholder-key-0000';
const BALANCES: UserBalances = { wallet: { lamports: 1n, tokenAccounts: [] }, allowance: null };

describe('the balance cache', () => {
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
    const balances = vi.fn<PortfolioSources['balances']>().mockResolvedValue(BALANCES);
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

  it('asks only for the currency', () => {
    expect(holdingsQuery('INR')).toBe('currency=INR');
  });
});

function request(query: string): Request {
  return new Request(`http://localhost:3000/api/portfolio?${query}`, {
    headers: { authorization: 'Bearer eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln' },
  });
}

function deps() {
  const balances = vi.fn<PortfolioSources['balances']>().mockResolvedValue(BALANCES);
  const verify = vi
    .fn<AccessTokenVerifier>()
    .mockResolvedValue({ ok: true, userId: 'did:privy:x', sessionId: 's' });
  const walletOf = (): Promise<WalletLookup> => Promise.resolve({ ok: true, address: WALLET });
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
      walletOf,
    },
  };
}

describe('GET /api/portfolio', () => {
  it('reads the signed-in wallet with no cache flag', async () => {
    const { deps: d, balances } = deps();
    const response = await handlePortfolioRequest(request('currency=USD'), d);
    expect(response.status).toBe(200);
    expect(balances).toHaveBeenCalledWith(WALLET, expect.any(String));
  });

  it.each(['fresh=1', 'fresh=0', 'fresh=true', 'fresh=1&fresh=1', `address=${WALLET}`])(
    'answers 400 for %s',
    async (extra) => {
      const { deps: d, balances } = deps();
      const response = await handlePortfolioRequest(request(`currency=USD&${extra}`), d);
      expect(response.status).toBe(400);
      expect(balances).not.toHaveBeenCalled();
    },
  );
});
