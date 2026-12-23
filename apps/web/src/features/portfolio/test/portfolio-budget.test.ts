import { address } from '@solana/kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccessTokenVerifier } from '@/features/auth/server/access-token';
import type { ServerLog } from '@/observability/server-log';
import {
  createBudgetSelector,
  PORTFOLIO_LIMITS,
  type BudgetSelectorDeps,
} from '../server/portfolio-budget';
import { handlePortfolioRequest } from '../server/portfolio-handler';
import type { WalletLookup } from '../server/verified-wallet';
import { createRequestBudget } from '../server/request-budget';
import type { BudgetStore } from '../server/shared-budget';
import type { PortfolioSources } from '../server/sources';

const USER_ID = 'did:privy:cmx5user00000000000000000';
/** Placeholders in the right shapes. Neither reaches a real database. */
const URL_VALUE = 'https://example-db-12345.upstash.io';
const TOKEN_VALUE = 'AXexampleTokenForTests0123456789abcdefghij=';
const UPSTASH = { UPSTASH_REDIS_REST_URL: URL_VALUE, UPSTASH_REDIS_REST_TOKEN: TOKEN_VALUE };

function setup() {
  const store = vi.fn<BudgetStore>().mockResolvedValue({ allowed: true, resetAt: 0 });
  const deps = {
    memory: vi.fn(createRequestBudget({ ...PORTFOLIO_LIMITS, now: () => 0 })),
    connect: vi.fn<BudgetSelectorDeps['connect']>(() => store),
    log: vi.fn<ServerLog>(),
  };
  return { deps, store, select: createBudgetSelector(deps) };
}

describe('createBudgetSelector', () => {
  it.each([
    ['unset', {}],
    ['blank', { UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '' }],
  ])('uses the in-memory budget alone, quietly, when both variables are %s', (_label, env) => {
    const { deps, select } = setup();
    const budget = select(env);
    expect(budget).toBe(deps.memory);
    expect(Array.from({ length: 11 }, () => budget(USER_ID))).toEqual([
      ...Array<{ ok: true }>(10).fill({ ok: true }),
      { ok: false, retryAfterSeconds: 2 },
    ]);
    expect(deps.connect).not.toHaveBeenCalled();
    expect(deps.log).not.toHaveBeenCalled();
  });

  it('uses the shared budget when both are set, connecting once and charging memory too', async () => {
    const { deps, store, select } = setup();
    const budget = select(UPSTASH);
    expect(select(UPSTASH)).toBe(budget);
    await expect(budget(USER_ID)).resolves.toEqual({ ok: true });
    expect(deps.connect).toHaveBeenCalledTimes(1);
    expect(deps.connect).toHaveBeenCalledWith({ url: URL_VALUE, token: TOKEN_VALUE });
    expect(store).toHaveBeenCalledTimes(1);
    expect(deps.memory).toHaveBeenCalledTimes(1);
  });

  it('connects again when the configuration changes', () => {
    const { deps, select } = setup();
    select(UPSTASH);
    select({ ...UPSTASH, UPSTASH_REDIS_REST_TOKEN: `${TOKEN_VALUE}x` });
    expect(deps.connect).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['only the URL set', { UPSTASH_REDIS_REST_URL: URL_VALUE }, { url: 'ok', token: 'missing' }],
    [
      'only the token set',
      { UPSTASH_REDIS_REST_TOKEN: TOKEN_VALUE },
      { url: 'missing', token: 'ok' },
    ],
    [
      'a URL that is not https',
      { ...UPSTASH, UPSTASH_REDIS_REST_URL: 'http://example-db-12345.upstash.io' },
      { url: 'malformed', token: 'ok' },
    ],
    [
      'a token with a line break',
      { ...UPSTASH, UPSTASH_REDIS_REST_TOKEN: `${TOKEN_VALUE}\n` },
      { url: 'ok', token: 'malformed' },
    ],
  ])('uses the in-memory budget with %s, logging the states once', (_label, env, states) => {
    const { deps, select } = setup();
    expect(select(env)).toBe(deps.memory);
    expect(select(env)).toBe(deps.memory);
    expect(deps.connect).not.toHaveBeenCalled();
    expect(deps.log.mock.calls).toEqual([['portfolio.budget_store_unconfigured', states]]);
    const logged = JSON.stringify(deps.log.mock.calls);
    expect(logged).not.toContain(TOKEN_VALUE);
    expect(logged).not.toContain('example-db');
  });
});

describe('handlePortfolioRequest without Upstash configured', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("spends this instance's own budget: 10 back to back, then 429", async () => {
    // Only Date is faked: the clock stands still until the test moves it.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-04T10:00:00.000Z') });
    const sources: PortfolioSources = {
      balances: () =>
        Promise.resolve({ wallet: { lamports: 0n, tokenAccounts: [] }, allowance: null }),
      usdPrices: () => Promise.resolve(new Map()),
      usdRates: () => Promise.resolve({ date: '2026-12-02', rates: {} }),
    };
    const verify = vi
      .fn<AccessTokenVerifier>()
      .mockResolvedValue({ ok: true, userId: `${USER_ID}-own`, sessionId: 'session-1' });
    const deps = {
      env: {
        NEXT_PUBLIC_PRIVY_APP_ID: 'cmx5lad1k011p0gl5c9nqdy0i',
        HELIUS_API_KEY: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        JUPITER_API_KEY: 'jup-test-key-0123456789',
      },
      verifierFor: () => verify,
      sources,
      log: vi.fn<ServerLog>(),
      walletOf: (): Promise<WalletLookup> =>
        Promise.resolve({
          ok: true,
          address: address('7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'),
        }),
    };
    const request = () =>
      new Request('http://localhost:3000/api/portfolio?currency=USD', {
        headers: { authorization: 'Bearer token-1' },
      });
    const statuses: number[] = [];
    for (let i = 0; i < 10; i += 1) {
      statuses.push((await handlePortfolioRequest(request(), deps)).status);
    }
    expect(statuses).toEqual(Array<number>(10).fill(200));

    const refused = await handlePortfolioRequest(request(), deps);
    expect(refused.status).toBe(429);
    expect(refused.headers.get('retry-after')).toBe('2');
    vi.advanceTimersByTime(1999);
    expect((await handlePortfolioRequest(request(), deps)).status).toBe(429);
    vi.advanceTimersByTime(1);
    expect((await handlePortfolioRequest(request(), deps)).status).toBe(200);
    expect(deps.log).not.toHaveBeenCalled();
  });
});
