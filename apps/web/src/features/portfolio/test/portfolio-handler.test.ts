import { address } from '@solana/kit';
import { describe, expect, it, vi } from 'vitest';
import type { AccessTokenResult, AccessTokenVerifier } from '@/features/auth/server/access-token';
import type { ServerLog } from '@/observability/server-log';
import { handlePortfolioRequest, type PortfolioRequestDeps } from '../server/portfolio-handler';
import type { WalletLookup } from '../server/verified-wallet';
import { createRequestBudget } from '../server/request-budget';
import type { PortfolioSources } from '../server/sources';
import { UpstreamError } from '../server/upstream';
import { TOKENS } from '../tokens';

const APP_ID = 'cmx5lad1k011p0gl5c9nqdy0i';
const USER_ID = 'did:privy:cmx5user00000000000000000';
const WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
/** Placeholders in the right shapes. Neither is a real key. */
const HELIUS_KEY = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const JUPITER_KEY = 'jup-test-key-0123456789';
const TOKEN = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln';

const SIGNED_IN: AccessTokenResult = { ok: true, userId: USER_ID, sessionId: 'session-1' };

function get(query: string, authorization: string | null = `Bearer ${TOKEN}`): Request {
  const headers = new Headers();
  if (authorization !== null) headers.set('authorization', authorization);
  return new Request(`http://localhost:3000/api/portfolio${query}`, { headers });
}

/** When the stand-in balances were read from the chain. */
const READ_AT = Date.parse('2026-12-03T10:00:00.000Z');

function liveLikeSources(): PortfolioSources {
  return {
    balances: vi.fn<PortfolioSources['balances']>().mockResolvedValue({
      wallet: {
        lamports: 2_000_000_000n,
        tokenAccounts: [{ mint: TOKENS.USDC.mint, amount: 10_000_000n }],
      },
      allowance: null,
      fetchedAt: READ_AT,
    }),
    usdPrices: vi.fn<PortfolioSources['usdPrices']>().mockResolvedValue(
      new Map([
        [TOKENS.SOL.mint, { usdPrice: 200, change24hPct: 5 }],
        [TOKENS.USDC.mint, { usdPrice: 1, change24hPct: 0 }],
      ]),
    ),
    usdRates: vi
      .fn<PortfolioSources['usdRates']>()
      .mockResolvedValue({ date: '2026-12-02', rates: { INR: 90, EUR: 0.9 } }),
  };
}

function setup(overrides: Partial<PortfolioRequestDeps> = {}) {
  const log = vi.fn<ServerLog>();
  const verify = vi.fn<AccessTokenVerifier>().mockResolvedValue(SIGNED_IN);
  const sources = liveLikeSources();
  const deps: PortfolioRequestDeps = {
    env: {
      NEXT_PUBLIC_PRIVY_APP_ID: APP_ID,
      HELIUS_API_KEY: HELIUS_KEY,
      JUPITER_API_KEY: JUPITER_KEY,
    },
    verifierFor: () => verify,
    sources,
    // Each test gets a budget of its own, so none spends another's.
    budget: createRequestBudget({ burst: 10, perMinute: 30 }),
    log,
    walletOf: (): Promise<WalletLookup> => Promise.resolve({ ok: true, address: address(WALLET) }),
    ...overrides,
  };
  return { deps, log, verify, sources };
}

const VALID = '?currency=INR';

describe('handlePortfolioRequest: sign-in', () => {
  it('answers a request with no token with a bare Bearer challenge, fetching nothing', async () => {
    const { deps, verify, sources } = setup();
    const response = await handlePortfolioRequest(get(VALID, null), deps);
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe('Bearer');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ error: 'unauthorized' });
    expect(verify).not.toHaveBeenCalled();
    expect(sources.balances).not.toHaveBeenCalled();
  });

  it('refuses a token that fails verification with error="invalid_token"', async () => {
    const { deps, verify, sources } = setup();
    verify.mockResolvedValue({ ok: false, reason: 'expired' });
    const response = await handlePortfolioRequest(get(VALID), deps);
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe('Bearer error="invalid_token"');
    expect(verify).toHaveBeenCalledWith(TOKEN);
    expect(sources.balances).not.toHaveBeenCalled();
  });

  it('answers 503 when the Privy app ID is missing', async () => {
    const { deps, log } = setup();
    const response = await handlePortfolioRequest(get(VALID), { ...deps, env: {} });
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('30');
    expect(log).toHaveBeenCalledWith('auth.privy_env_invalid');
  });

  it('checks sign-in before it looks at the query', async () => {
    const { deps } = setup();
    const response = await handlePortfolioRequest(get('?address=nope', null), deps);
    expect(response.status).toBe(401);
  });
});

describe('handlePortfolioRequest: query', () => {
  it.each([
    ['no query', ''],
    ['no currency', `?address=${WALLET}`],
    ['an address in the query', `?address=${WALLET}&currency=INR`],
    ['an Ethereum address', '?address=0x52908400098527886E0F7030069857D2E4169EE7&currency=INR'],
    ['an address with a character outside base58', `?address=0${WALLET.slice(1)}&currency=INR`],
    ['an address too short to be 32 bytes', `?address=${WALLET.slice(0, 31)}&currency=INR`],
    ['base58 that decodes to more than 32 bytes', `?address=${'z'.repeat(44)}&currency=INR`],
    ['an unsupported currency', '?currency=BGN'],
    ['a currency in lower case', '?currency=inr'],
    ['two currencies', '?currency=INR&currency=USD'],
    ['a client cache flag', '?currency=INR&fresh=1'],
  ])('answers 400 for %s, fetching nothing', async (_label, query) => {
    const { deps, sources } = setup();
    const response = await handlePortfolioRequest(get(query), deps);
    expect(response.status).toBe(400);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ error: 'bad_request' });
    expect(sources.balances).not.toHaveBeenCalled();
  });
});

describe('handlePortfolioRequest: answers', () => {
  it('returns the holdings, never cached', async () => {
    const { deps, log, sources } = setup();
    const response = await handlePortfolioRequest(get(VALID), deps);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      currency: 'INR',
      fxDate: '2026-12-02',
      total: 36900,
      change24hPct: expect.closeTo((36900 / (36000 / 1.05 + 900) - 1) * 100, 10) as number,
      partial: false,
      pricesUnavailable: false,
      tokens: [
        { symbol: 'SOL', amount: '2', price: 18000, value: 36000, change24hPct: 5 },
        { symbol: 'USDC', amount: '10', price: 90, value: 900, change24hPct: 0 },
      ],
      allowance: { state: 'none' },
      // When the balances were read, not when this request was answered.
      asOf: '2026-12-03T10:00:00.000Z',
    });
    expect(sources.balances).toHaveBeenCalledWith(WALLET, HELIUS_KEY);
    expect(sources.usdPrices).toHaveBeenCalledWith(
      [TOKENS.SOL.mint, TOKENS.USDC.mint, TOKENS.USDT.mint],
      JUPITER_KEY,
    );
    expect(log).not.toHaveBeenCalled();
  });

  it('values USD at a rate of 1 without asking for exchange rates', async () => {
    const { deps, sources } = setup();
    const response = await handlePortfolioRequest(get('?currency=USD'), deps);
    const body = (await response.json()) as { currency: string; total: number };
    expect(body).toMatchObject({ currency: 'USD', fxDate: null, total: 410 });
    expect(sources.usdRates).not.toHaveBeenCalled();
  });

  it('values USD even while exchange rates are down', async () => {
    const { deps, log, sources } = setup();
    vi.mocked(sources.usdRates).mockRejectedValue(new UpstreamError('frankfurter', 'timeout', 'x'));
    const response = await handlePortfolioRequest(get('?currency=USD'), deps);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ total: 410, pricesUnavailable: false });
    expect(log).not.toHaveBeenCalled();
  });

  it('reports an unknown 24-hour change, never "no change", when Jupiter has none', async () => {
    const { deps, sources } = setup();
    vi.mocked(sources.balances).mockResolvedValue({
      wallet: { lamports: 2_000_000_000n, tokenAccounts: [] },
      allowance: null,
    });
    vi.mocked(sources.usdPrices).mockResolvedValue(
      new Map([[TOKENS.SOL.mint, { usdPrice: 200, change24hPct: null }]]),
    );
    const response = await handlePortfolioRequest(get(VALID), deps);
    expect(await response.json()).toMatchObject({
      total: 36000,
      change24hPct: null,
      tokens: [{ symbol: 'SOL', amount: '2', value: 36000, change24hPct: null }],
    });
  });
});

describe('handlePortfolioRequest: server faults', () => {
  it.each([
    ['both keys missing', {}, { helius: 'missing', jupiter: 'missing' }],
    [
      'the Helius key missing',
      { JUPITER_API_KEY: JUPITER_KEY },
      { helius: 'missing', jupiter: 'ok' },
    ],
    [
      'a malformed Helius key',
      { HELIUS_API_KEY: `${HELIUS_KEY} `, JUPITER_API_KEY: JUPITER_KEY },
      { helius: 'malformed', jupiter: 'ok' },
    ],
  ])('answers 503 with %s, logging which, never the values', async (_label, keys, states) => {
    const { deps, log, sources } = setup();
    const env = { NEXT_PUBLIC_PRIVY_APP_ID: APP_ID, ...keys };
    const response = await handlePortfolioRequest(get(VALID), { ...deps, env });
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('30');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ error: 'unavailable' });
    expect(log).toHaveBeenCalledWith('portfolio.keys_unavailable', states);
    expect(JSON.stringify(log.mock.calls)).not.toContain(HELIUS_KEY);
    expect(sources.balances).not.toHaveBeenCalled();
  });

  it('answers 502 when the balances fail, and logs the cause without the key', async () => {
    const { deps, log, sources } = setup();
    const fault = new UpstreamError('helius', 'network', `fetch failed ?api-key=${HELIUS_KEY}`);
    vi.mocked(sources.balances).mockRejectedValue(fault);
    const response = await handlePortfolioRequest(get(VALID), deps);

    expect(response.status).toBe(502);
    expect(response.headers.get('retry-after')).toBe('30');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await response.text();
    expect(JSON.parse(body)).toEqual({ error: 'upstream_unavailable' });
    expect(log).toHaveBeenCalledWith('portfolio.upstream_unavailable', {
      source: 'helius',
      failure: 'network',
      detail: 'helius network: fetch failed ?api-key=[redacted]',
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain(HELIUS_KEY);
    expect(body).not.toContain(HELIUS_KEY);
  });

  it.each([
    ['prices', 'usdPrices', new UpstreamError('jupiter', 'status', 'HTTP 503')],
    ['exchange rates', 'usdRates', new UpstreamError('frankfurter', 'timeout', 'gave up')],
  ] as const)(
    'keeps the balances when %s fail, unvalued and flagged, and logs why',
    async (_label, failing, fault) => {
      const { deps, log, sources } = setup();
      vi.mocked(sources[failing]).mockRejectedValue(fault);
      const response = await handlePortfolioRequest(get(VALID), deps);

      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({
        currency: 'INR',
        fxDate: null,
        total: null,
        change24hPct: null,
        partial: true,
        pricesUnavailable: true,
        tokens: [
          { symbol: 'SOL', amount: '2', price: null, value: null, change24hPct: null },
          { symbol: 'USDC', amount: '10', price: null, value: null, change24hPct: null },
        ],
        allowance: { state: 'none' },
        asOf: '2026-12-03T10:00:00.000Z',
      });
      expect(log).toHaveBeenCalledWith('portfolio.prices_unavailable', {
        source: fault.source,
        failure: fault.failure,
        detail: fault.message,
      });
    },
  );

  it('keeps the balances, unvalued, when the rate table lacks the currency', async () => {
    const { deps, log, sources } = setup();
    vi.mocked(sources.usdRates).mockResolvedValue({ date: '2026-12-02', rates: { EUR: 0.9 } });
    const response = await handlePortfolioRequest(get(VALID), deps);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ total: null, pricesUnavailable: true });
    expect(log).toHaveBeenCalledWith('portfolio.prices_unavailable', {
      source: 'frankfurter',
      failure: 'shape',
      detail: 'frankfurter shape: no rate for INR',
    });
  });

  it.each([
    ['missing', undefined],
    ['missing', ''],
    ['malformed', 'jup/not-a-key/0123456789'],
  ] as const)(
    'shows the balances, unvalued, when the Jupiter key is %s (%j)',
    async (state, jupiterKey) => {
      const { deps, log, sources } = setup();
      const env = { NEXT_PUBLIC_PRIVY_APP_ID: APP_ID, HELIUS_API_KEY: HELIUS_KEY };
      const response = await handlePortfolioRequest(get(VALID), {
        ...deps,
        env: jupiterKey === undefined ? env : { ...env, JUPITER_API_KEY: jupiterKey },
      });

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        currency: 'INR',
        fxDate: null,
        total: null,
        change24hPct: null,
        partial: true,
        pricesUnavailable: true,
        tokens: [
          { symbol: 'SOL', amount: '2', price: null, value: null, change24hPct: null },
          { symbol: 'USDC', amount: '10', price: null, value: null, change24hPct: null },
        ],
        allowance: { state: 'none' },
        asOf: '2026-12-03T10:00:00.000Z',
      });
      expect(sources.balances).toHaveBeenCalledWith(WALLET, HELIUS_KEY);
      // Nothing to price with, so neither prices nor an exchange rate are asked for.
      expect(sources.usdPrices).not.toHaveBeenCalled();
      expect(sources.usdRates).not.toHaveBeenCalled();
      expect(log.mock.calls).toEqual([['portfolio.prices_key_unavailable', { jupiter: state }]]);
      if (jupiterKey) expect(JSON.stringify(log.mock.calls)).not.toContain(jupiterKey);
    },
  );

  it('logs a missing Jupiter key once, not on every request', async () => {
    const { deps, log } = setup();
    const env = { NEXT_PUBLIC_PRIVY_APP_ID: APP_ID, HELIUS_API_KEY: HELIUS_KEY };
    for (let request = 0; request < 3; request += 1) {
      const response = await handlePortfolioRequest(get(VALID), { ...deps, env });
      expect(response.status).toBe(200);
    }
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('answers in US dollars without the Jupiter key too, asking for no exchange rate', async () => {
    const { deps, sources } = setup();
    const env = { NEXT_PUBLIC_PRIVY_APP_ID: APP_ID, HELIUS_API_KEY: HELIUS_KEY };
    const response = await handlePortfolioRequest(get('?currency=USD'), {
      ...deps,
      env,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ currency: 'USD', pricesUnavailable: true });
    expect(sources.usdRates).not.toHaveBeenCalled();
  });

  it.each(['balances', 'usdPrices'] as const)(
    'lets an error from %s that is not an upstream failure propagate, since it is a bug',
    async (failing) => {
      const { deps, sources } = setup();
      vi.mocked(sources[failing]).mockRejectedValue(new TypeError('bug'));
      await expect(handlePortfolioRequest(get(VALID), deps)).rejects.toThrow('bug');
    },
  );
});

const OTHER = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';

describe('handlePortfolioRequest: the signed-in wallet', () => {
  it('reads the verified wallet and never an address from the query', async () => {
    const { deps, sources } = setup();
    const response = await handlePortfolioRequest(get('?currency=INR'), {
      ...deps,
      walletOf: (): Promise<WalletLookup> =>
        Promise.resolve({ ok: true, address: address(WALLET) }),
    });
    expect(response.status).toBe(200);
    expect(sources.balances).toHaveBeenCalledWith(WALLET, HELIUS_KEY);
  });

  it('refuses a signed-in user who has no verified wallet, fetching nothing', async () => {
    const { deps, sources } = setup();
    const response = await handlePortfolioRequest(get('?currency=INR'), {
      ...deps,
      walletOf: (): Promise<WalletLookup> => Promise.resolve({ ok: false, reason: 'none' }),
    });
    expect(response.status).toBe(403);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ error: 'wallet_required' });
    expect(sources.balances).not.toHaveBeenCalled();
  });

  it('answers 400 when the query names an address, and does not fetch that address', async () => {
    const { deps, sources } = setup();
    const response = await handlePortfolioRequest(get(`?address=${OTHER}&currency=INR`), {
      ...deps,
      walletOf: (): Promise<WalletLookup> =>
        Promise.resolve({ ok: true, address: address(WALLET) }),
    });
    expect(response.status).toBe(400);
    expect(sources.balances).not.toHaveBeenCalled();
  });

  it('answers 503 not_configured when there is no database to read the user from', async () => {
    const { deps, sources, log } = setup();
    const response = await handlePortfolioRequest(get('?currency=INR'), {
      ...deps,
      walletOf: undefined,
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'not_configured' });
    expect(sources.balances).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('portfolio.user_unavailable', { reason: 'url_missing' });
  });
});
