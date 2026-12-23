import { address } from '@solana/kit';
import { describe, expect, it, vi } from 'vitest';
import type { AccessTokenVerifier } from '@/features/auth/server/access-token';
import type { ServerLog } from '@/observability/server-log';
import type { UsdPrices, UserBalances } from '../holdings';
import { fetchWalletBalances } from '../server/helius';
import { fetchUsdPrices } from '../server/jupiter';
import { handlePortfolioRequest, type PortfolioRequestDeps } from '../server/portfolio-handler';
import type { WalletLookup } from '../server/verified-wallet';
import { createRequestBudget, type RequestBudget } from '../server/request-budget';
import { cachedSources, type PortfolioSources } from '../server/sources';
import type { Fetch } from '../server/upstream';
import { TOKENS } from '../tokens';

const APP_ID = 'cmx5lad1k011p0gl5c9nqdy0i';
const USER_ID = 'did:privy:cmx5user00000000000000000';
const WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
/** Placeholders in the right shapes. Neither is a real key. */
const HELIUS_KEY = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const JUPITER_KEY = 'jup-test-key-0123456789';
const VALID = '?currency=INR';

const BALANCES: UserBalances = {
  wallet: { lamports: 1_000_000_000n, tokenAccounts: [] },
  allowance: null,
};
const PRICES: UsdPrices = new Map([[TOKENS.SOL.mint, { usdPrice: 200, change24hPct: 1 }]]);

function get(query = VALID, signal?: AbortSignal, token: string | null = 'token-1'): Request {
  const headers = new Headers();
  if (token !== null) headers.set('authorization', `Bearer ${token}`);
  return new Request(`http://localhost:3000/api/portfolio${query}`, { headers, signal });
}

function stubSources(): PortfolioSources {
  return {
    balances: vi.fn<PortfolioSources['balances']>().mockResolvedValue(BALANCES),
    usdPrices: vi.fn<PortfolioSources['usdPrices']>().mockResolvedValue(PRICES),
    usdRates: vi
      .fn<PortfolioSources['usdRates']>()
      .mockResolvedValue({ date: '2026-12-02', rates: { INR: 90 } }),
  };
}

function setup(overrides: Partial<PortfolioRequestDeps> = {}) {
  const log = vi.fn<ServerLog>();
  const verify = vi
    .fn<AccessTokenVerifier>()
    .mockResolvedValue({ ok: true, userId: USER_ID, sessionId: 'session-1' });
  const deps: PortfolioRequestDeps = {
    env: {
      NEXT_PUBLIC_PRIVY_APP_ID: APP_ID,
      HELIUS_API_KEY: HELIUS_KEY,
      JUPITER_API_KEY: JUPITER_KEY,
    },
    verifierFor: () => verify,
    sources: stubSources(),
    budget: createRequestBudget({ burst: 10, perMinute: 30 }),
    log,
    walletOf: (): Promise<WalletLookup> => Promise.resolve({ ok: true, address: address(WALLET) }),
    ...overrides,
  };
  return { deps, log };
}

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: Error) => void = () => undefined;
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/** Lets every pending promise callback run, as far as each can get. */
function settleCallbacks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('handlePortfolioRequest: the request budget', () => {
  it('answers 429 with Retry-After once the budget is spent, fetching nothing', async () => {
    const sources = stubSources();
    const budget = createRequestBudget({ burst: 2, perMinute: 30, now: () => 0 });
    const { deps } = setup({ sources, budget });
    expect((await handlePortfolioRequest(get(), deps)).status).toBe(200);
    expect((await handlePortfolioRequest(get(), deps)).status).toBe(200);

    const refused = await handlePortfolioRequest(get(), deps);
    expect(refused.status).toBe(429);
    expect(refused.headers.get('retry-after')).toBe('2');
    expect(refused.headers.get('cache-control')).toBe('no-store');
    expect(await refused.json()).toEqual({ error: 'rate_limited' });
    expect(sources.balances).toHaveBeenCalledTimes(2);
  });

  it("spends the signed-in user's budget, and none before sign-in", async () => {
    const budget = vi.fn<RequestBudget>().mockReturnValue({ ok: true });
    const { deps } = setup({ budget });
    expect((await handlePortfolioRequest(get(VALID, undefined, null), deps)).status).toBe(401);
    expect(budget).not.toHaveBeenCalled();
    await handlePortfolioRequest(get(), deps);
    expect(budget).toHaveBeenCalledWith(USER_ID);
  });

  it('counts a malformed request against the budget too', async () => {
    const budget = vi.fn<RequestBudget>().mockReturnValue({ ok: false, retryAfterSeconds: 5 });
    const { deps } = setup({ budget });
    const response = await handlePortfolioRequest(get('?address=nope'), deps);
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('5');
  });
});

describe('handlePortfolioRequest: a browser that leaves', () => {
  it('starts nothing for a request the browser has already aborted', async () => {
    const sources = stubSources();
    const { deps } = setup({ sources });
    const response = await handlePortfolioRequest(get(VALID, AbortSignal.abort()), deps);
    expect(response.status).toBe(499);
    expect(sources.balances).not.toHaveBeenCalled();
  });

  it('stops waiting on abort, leaving the shared call to the request still waiting', async () => {
    const balances = deferred<UserBalances>();
    const upstream = stubSources();
    vi.mocked(upstream.balances).mockReturnValue(balances.promise);
    const { deps } = setup({ sources: cachedSources(upstream) });

    const browser = new AbortController();
    const abandoned = handlePortfolioRequest(get(VALID, browser.signal), deps);
    const waiting = handlePortfolioRequest(get(), deps);
    await settleCallbacks();
    browser.abort();

    expect((await abandoned).status).toBe(499);
    balances.resolve(BALANCES);
    const answer = await waiting;
    expect(answer.status).toBe(200);
    expect(await answer.json()).toMatchObject({ total: 18000 });
    expect(upstream.balances).toHaveBeenCalledTimes(1);
    expect(upstream.usdPrices).toHaveBeenCalledTimes(1);
  });

  it('logs a bug in abandoned work, which nobody is waiting for any more', async () => {
    const balances = deferred<UserBalances>();
    const upstream = stubSources();
    vi.mocked(upstream.balances).mockReturnValue(balances.promise);
    const { deps, log } = setup({ sources: upstream });

    const browser = new AbortController();
    const abandoned = handlePortfolioRequest(get(VALID, browser.signal), deps);
    await settleCallbacks();
    browser.abort();
    expect((await abandoned).status).toBe(499);

    balances.reject(new TypeError('a bug, not an upstream fault'));
    await settleCallbacks();
    expect(log).toHaveBeenCalledWith('portfolio.abandoned_request_failed', { error: 'TypeError' });
  });

  it('reuses the balances and prices for a currency switch', async () => {
    const upstream = stubSources();
    const { deps } = setup({ sources: cachedSources(upstream) });
    await handlePortfolioRequest(get(), deps);
    const switched = await handlePortfolioRequest(get('?currency=USD'), deps);
    expect(await switched.json()).toMatchObject({ currency: 'USD', total: 200 });
    expect(upstream.balances).toHaveBeenCalledTimes(1);
    expect(upstream.usdPrices).toHaveBeenCalledTimes(1);
  });
});

describe('handlePortfolioRequest: response bodies in logs', () => {
  it('never logs any of a body that is not JSON', async () => {
    const page = '<html><title>Gateway error</title>secret-ish 4111111111111111</html>';
    const html = vi.fn<Fetch>(() => Promise.resolve(new Response(page)));
    const sources: PortfolioSources = {
      balances: async (address, apiKey) => ({
        wallet: await fetchWalletBalances(address, { apiKey, fetch: html }),
        allowance: null,
      }),
      usdPrices: (mints, apiKey) => fetchUsdPrices(mints, { apiKey, fetch: html }),
      usdRates: () => Promise.resolve({ date: '2026-12-02', rates: { INR: 90 } }),
    };
    const { deps, log } = setup({ sources });
    const response = await handlePortfolioRequest(get(), deps);

    expect(response.status).toBe(502);
    expect(log).toHaveBeenCalledWith('portfolio.upstream_unavailable', {
      source: 'helius',
      failure: 'body',
      detail: 'helius body: not JSON',
    });
    expect(log).toHaveBeenCalledWith('portfolio.prices_unavailable', {
      source: 'jupiter',
      failure: 'body',
      detail: 'jupiter body: not JSON',
    });
    const logged = JSON.stringify(log.mock.calls);
    for (const part of ['<html', 'Gateway', 'secret-ish', '4111111111111111']) {
      expect(logged).not.toContain(part);
    }
  });

  it("never logs a property name the provider chose (the audit's fixture)", async () => {
    // Valid JSON with an unexpected key, named by the provider.
    const prices = {
      [TOKENS.SOL.mint]: { usdPrice: 200, priceChange24h: 1 },
      example_provider_message: { message: 'provider-private-text' },
    };
    const jupiter = vi.fn<Fetch>(() => Promise.resolve(Response.json(prices)));
    const sources: PortfolioSources = {
      ...stubSources(),
      usdPrices: (mints, apiKey) => fetchUsdPrices(mints, { apiKey, fetch: jupiter }),
    };
    const { deps, log } = setup({ sources });
    const response = await handlePortfolioRequest(get(), deps);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ pricesUnavailable: true });
    expect(log).toHaveBeenCalledWith('portfolio.prices_unavailable', {
      source: 'jupiter',
      failure: 'shape',
      detail: 'jupiter shape: *.* (depth 2): invalid_type',
    });
    const logged = JSON.stringify(log.mock.calls);
    for (const part of ['example_provider_message', 'provider-private-text']) {
      expect(logged).not.toContain(part);
    }
  });
});
