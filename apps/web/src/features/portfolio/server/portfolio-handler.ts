import 'server-only';
import type { Address } from '@solana/kit';
import { TOKEN_SYMBOLS } from '@voxsol/intents';
import type { EnvSource } from '@/features/auth/public-env';
import type { AccessTokenVerifier } from '@/features/auth/server/access-token';
import {
  authenticateRequest,
  NO_STORE,
  RETRY_AFTER_SECONDS,
  unavailable,
} from '@/features/auth/server/request-auth';
import { notConfiguredResponse } from '@/server/db-response';
import { errorName } from '@/observability/error-detail';
import { logServerError, type LogValue, type ServerLog } from '@/observability/server-log';
import { isSupportedCurrency, type CurrencyCode } from '../currencies';
import {
  buildHoldings,
  buildUnpricedHoldings,
  type FxQuote,
  type Holdings,
  type UsdPrices,
  type UserBalances,
} from '../holdings';
import { TOKENS } from '../tokens';
import { reportConfigProblem } from './config-report';
import { readPortfolioKeys, type PortfolioKeys } from './env';
import { portfolioBudget } from './portfolio-budget';
import type { RequestBudget } from './request-budget';
import { takeBalanceRefresh } from './balance-refresh';
import { LIVE_SOURCES, type PortfolioSources } from './sources';
import { UpstreamError } from './upstream';
import { verifiedWallet, type WalletLookup } from './verified-wallet';

export interface PortfolioRequestDeps {
  /** `process.env` in the route, a plain object in tests. */
  readonly env: EnvSource;
  /** Builds the verifier for an app ID. Defaults to Privy's published keys. */
  readonly verifierFor?: (appId: string) => AccessTokenVerifier;
  /** Defaults to the live, cached sources (sources.ts). */
  readonly sources?: PortfolioSources;
  /**
   * Each user's request budget. Defaults to portfolio-budget.ts: shared
   * through Upstash once it is configured, else this server instance's own.
   */
  readonly budget?: RequestBudget;
  readonly log?: ServerLog;
  /**
   * The signed-in user's verified wallet. Defaults to the users table
   * (verified-wallet.ts). Tests and the live rehearsal pass a wallet they
   * already hold, so they never open a database.
   */
  readonly walletOf?: (privyUserId: string) => Promise<WalletLookup>;
}

/** The mint that prices each supported token; SOL's is wrapped SOL. */
const PRICE_MINTS = TOKEN_SYMBOLS.map((symbol) => TOKENS[symbol].mint);

/**
 * The response body: the holdings, and when their balances were read from
 * the chain (ISO 8601). Balances are reused for a few seconds, so this can
 * be earlier than the request, and the screen shows it as "Updated".
 */
type PortfolioAnswer = Holdings & { readonly asOf: string };

/**
 * GET /api/portfolio?currency=<code>: the signed-in user's balances, valued
 * in one of the supported currencies. Signed-in users only, checked exactly
 * as /api/me checks them, and each within a request budget (429 with
 * Retry-After once it is spent). Never cached by the browser; upstream
 * faults are logged without URLs, keys or bodies.
 *
 * The wallet is the one on the user record, never a query parameter, so the
 * address does not land in the host's request log. A user with no verified
 * wallet is refused. The user's AI allowance counts in the total beside the
 * wallet; when it can't be read the answer says so. Only the wallet's own
 * balances failing fails the request (502), and only a missing or malformed
 * Helius key is unavailable (503). Without prices, an exchange rate or a
 * usable Jupiter key, the balances still come back, unvalued, with
 * `pricesUnavailable` set. USD never asks for exchange rates.
 *
 * After this server records the user's own send or swap as final, the next
 * read skips the balance cache once. A query cannot ask for that.
 */
export async function handlePortfolioRequest(
  request: Request,
  deps: PortfolioRequestDeps,
): Promise<Response> {
  const log = deps.log ?? logServerError;
  const auth = await authenticateRequest(request, { ...deps, log });
  if (!auth.ok) return auth.response;

  const budget = await (deps.budget ?? portfolioBudget(deps.env))(auth.userId);
  if (!budget.ok) return tooManyRequests(budget.retryAfterSeconds);

  const currency = readQuery(new URL(request.url).searchParams);
  if (currency === null) {
    return Response.json({ error: 'bad_request' }, { status: 400, headers: NO_STORE });
  }
  const lookup = deps.walletOf ?? ((id: string) => verifiedWallet(id, deps.env, log));
  const wallet = await lookup(auth.userId);
  if (!wallet.ok) return walletRefusal(wallet.reason);

  const keys = readPortfolioKeys(deps.env);
  if (!keys.ok) {
    log('portfolio.keys_unavailable', { helius: keys.helius, jupiter: keys.jupiter });
    return unavailable();
  }
  if (keys.jupiter !== 'ok') {
    reportConfigProblem(log, 'portfolio.prices_key_unavailable', { jupiter: keys.jupiter });
  }

  // The browser may have left while the token was checked: then start nothing.
  if (request.signal.aborted) return browserGone();
  const holdings = loadHoldings(
    wallet.address,
    currency,
    keys.keys,
    deps.sources ?? LIVE_SOURCES,
    log,
  );
  return respond(holdings, request.signal, log);
}

/**
 * One supported currency code, given exactly once. Any other parameter,
 * including an address or a cache flag, is refused: the wallet comes from
 * the user record, and only this server decides when to skip the cache.
 */
function readQuery(params: URLSearchParams): CurrencyCode | null {
  const currency = onlyValue(params, 'currency');
  if (currency === null || !isSupportedCurrency(currency)) return null;
  for (const name of params.keys()) {
    if (name !== 'currency') return null;
  }
  return currency;
}

function walletRefusal(reason: 'none' | 'not_configured' | 'unavailable'): Response {
  if (reason === 'none') {
    return Response.json({ error: 'wallet_required' }, { status: 403, headers: NO_STORE });
  }
  if (reason === 'not_configured') return notConfiguredResponse();
  return unavailable();
}

function onlyValue(params: URLSearchParams, name: string): string | null {
  const values = params.getAll(name);
  return values.length === 1 ? (values[0] ?? null) : null;
}

/**
 * The holdings as a response, or a 502 when the balances failed. When the
 * browser aborts its request first (a newer one replaced it), this stops
 * waiting at once. The upstream calls run on: another request may be
 * waiting on the same ones, and their answers fill the cache.
 */
async function respond(
  holdings: Promise<PortfolioAnswer>,
  signal: AbortSignal,
  log: ServerLog,
): Promise<Response> {
  try {
    const answer = await untilAborted(holdings, signal);
    if (answer === ABORTED) {
      logAbandonedFailure(holdings, log);
      return browserGone();
    }
    return Response.json(answer, { headers: NO_STORE });
  } catch (error) {
    if (!(error instanceof UpstreamError)) throw error;
    return upstreamUnavailable();
  }
}

async function loadHoldings(
  address: Address,
  currency: CurrencyCode,
  keys: PortfolioKeys,
  sources: PortfolioSources,
  log: ServerLog,
): Promise<PortfolioAnswer> {
  const [balances, valuation] = await Promise.all([
    loadBalances(address, keys.helius, sources, log),
    loadValuation(currency, keys.jupiter, sources, log),
  ]);
  const holdings =
    valuation === null
      ? buildUnpricedHoldings(balances, currency)
      : buildHoldings(balances, valuation.prices, valuation.fx);
  // Cached balances carry the time they were read; anything else was read just now.
  return { ...holdings, asOf: new Date(balances.fetchedAt ?? Date.now()).toISOString() };
}

/** The balances, which the answer can't do without: a failure is logged and fails the request. */
async function loadBalances(
  address: Address,
  heliusKey: string,
  sources: PortfolioSources,
  log: ServerLog,
): Promise<UserBalances> {
  try {
    // Only a read this server marked, after a final send or swap, skips the cache.
    const refresh = takeBalanceRefresh(address);
    return await (refresh
      ? sources.balances(address, heliusKey, { fresh: true })
      : sources.balances(address, heliusKey));
  } catch (error) {
    if (error instanceof UpstreamError) log('portfolio.upstream_unavailable', logFields(error));
    throw error;
  }
}

interface Valuation {
  readonly prices: UsdPrices;
  readonly fx: FxQuote;
}

/**
 * Prices and the exchange rate, or null when either is unavailable: the
 * balances are still worth showing without values. The failure is logged.
 * Without a pricing key nothing is asked for, not even an exchange rate,
 * since there would be nothing to convert; that problem was logged when the
 * keys were read.
 */
async function loadValuation(
  currency: CurrencyCode,
  jupiterKey: string | null,
  sources: PortfolioSources,
  log: ServerLog,
): Promise<Valuation | null> {
  if (jupiterKey === null) return null;
  try {
    const [prices, fx] = await Promise.all([
      sources.usdPrices(PRICE_MINTS, jupiterKey),
      fxQuote(currency, sources),
    ]);
    return { prices, fx };
  } catch (error) {
    if (!(error instanceof UpstreamError)) throw error;
    log('portfolio.prices_unavailable', logFields(error));
    return null;
  }
}

/** A dollar is a dollar: USD needs no rate table, so an exchange-rate outage can't touch it. */
async function fxQuote(currency: CurrencyCode, sources: PortfolioSources): Promise<FxQuote> {
  if (currency === 'USD') return { currency, rate: 1, date: null };
  const usdRates = await sources.usdRates();
  const rate = usdRates.rates[currency];
  if (rate === undefined) {
    // `currency` is one of our own supported codes (readQuery checked it), not text from the table.
    throw new UpstreamError('frankfurter', 'shape', `no rate for ${currency}`);
  }
  return { currency, rate, date: usdRates.date };
}

/** The message is built to be safe to log: no URL, key, address or response body. */
function logFields(error: UpstreamError): Record<string, LogValue> {
  return { source: error.source, failure: error.failure, detail: error.message };
}

/**
 * Nobody waits for abandoned work any more, but a bug in it must still reach
 * the logs. Upstream faults are logged where they happen, so only anything
 * else is logged here, by its name alone.
 */
function logAbandonedFailure(work: Promise<unknown>, log: ServerLog): void {
  work.catch((error: unknown) => {
    if (error instanceof UpstreamError) return;
    log('portfolio.abandoned_request_failed', {
      error: error instanceof Error ? errorName(error) : 'unknown',
    });
  });
}

const ABORTED = Symbol('aborted');

/** `work`'s result, or ABORTED as soon as `signal` aborts. The work itself carries on. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T | typeof ABORTED> {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      resolve(ABORTED);
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    void work.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', onAbort);
    });
  });
}

/**
 * The browser gave up on the request, so nobody reads this answer. 499 is
 * the usual "client closed request" status, so the logs say what happened.
 */
function browserGone(): Response {
  return new Response(null, { status: 499, headers: NO_STORE });
}

function tooManyRequests(retryAfterSeconds: number): Response {
  return Response.json(
    { error: 'rate_limited' },
    { status: 429, headers: { ...NO_STORE, 'Retry-After': String(retryAfterSeconds) } },
  );
}

function upstreamUnavailable(): Response {
  return Response.json(
    { error: 'upstream_unavailable' },
    { status: 502, headers: { ...NO_STORE, 'Retry-After': String(RETRY_AFTER_SECONDS) } },
  );
}
