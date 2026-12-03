import 'server-only';
import { isAddress, type Address } from '@solana/kit';
import { TOKEN_SYMBOLS } from '@voxsol/intents';
import type { EnvSource } from '@/features/auth/public-env';
import type { AccessTokenVerifier } from '@/features/auth/server/access-token';
import {
  authenticateRequest,
  NO_STORE,
  RETRY_AFTER_SECONDS,
  unavailable,
} from '@/features/auth/server/request-auth';
import { logServerError, type ServerLog } from '@/observability/server-log';
import { isSupportedCurrency, type CurrencyCode } from '../currencies';
import {
  buildHoldings,
  type FxQuote,
  type Holdings,
  type UsdPrices,
  type WalletBalances,
} from '../holdings';
import { TOKENS } from '../tokens';
import { readPortfolioKeys, type PortfolioKeys } from './env';
import { getUsdRates, type UsdRates } from './fx';
import { fetchWalletBalances } from './helius';
import { fetchUsdPrices } from './jupiter';
import { UpstreamError } from './upstream';

/** Where the portfolio's data comes from. Tests pass stand-ins, so no test touches the network. */
export interface PortfolioSources {
  readonly balances: (address: Address, heliusApiKey: string) => Promise<WalletBalances>;
  readonly usdPrices: (mints: readonly string[], jupiterApiKey: string) => Promise<UsdPrices>;
  readonly usdRates: () => Promise<UsdRates>;
}

export interface PortfolioRequestDeps {
  /** `process.env` in the route, a plain object in tests. */
  readonly env: EnvSource;
  /** Builds the verifier for an app ID. Defaults to Privy's published keys. */
  readonly verifierFor?: (appId: string) => AccessTokenVerifier;
  readonly sources?: PortfolioSources;
  readonly log?: ServerLog;
}

const LIVE_SOURCES: PortfolioSources = {
  balances: (address, apiKey) => fetchWalletBalances(address, { apiKey }),
  usdPrices: (mints, apiKey) => fetchUsdPrices(mints, { apiKey }),
  usdRates: getUsdRates,
};

/** The mint that prices each supported token; SOL's is wrapped SOL. */
const PRICE_MINTS = TOKEN_SYMBOLS.map((symbol) => TOKENS[symbol].mint);

interface PortfolioQuery {
  readonly address: Address;
  readonly currency: CurrencyCode;
}

/**
 * GET /api/portfolio?address=<base58>&currency=<code>: a wallet's balances,
 * valued in one of the supported currencies. Signed-in users only, checked
 * exactly as /api/me checks them. Never cached; upstream faults are logged
 * without URLs or keys and answered with a 502.
 *
 * Balances are public chain data, so for now any signed-in user may ask
 * about any valid address. With the users table, this gets bound to the
 * user's own wallet, and a per-user rate limit comes with Upstash.
 */
export async function handlePortfolioRequest(
  request: Request,
  deps: PortfolioRequestDeps,
): Promise<Response> {
  const log = deps.log ?? logServerError;
  const auth = await authenticateRequest(request, { ...deps, log });
  if (!auth.ok) return auth.response;

  const query = readQuery(new URL(request.url).searchParams);
  if (query === null) {
    return Response.json({ error: 'bad_request' }, { status: 400, headers: NO_STORE });
  }

  const keys = readPortfolioKeys(deps.env);
  if (!keys.ok) {
    log('portfolio.keys_unavailable', { helius: keys.helius, jupiter: keys.jupiter });
    return unavailable();
  }

  try {
    const holdings = await loadHoldings(query, keys.keys, deps.sources ?? LIVE_SOURCES);
    return Response.json(holdings, { headers: NO_STORE });
  } catch (error) {
    if (!(error instanceof UpstreamError)) throw error;
    // The message is built to be safe to log: no URL, key or address.
    log('portfolio.upstream_unavailable', {
      source: error.source,
      failure: error.failure,
      detail: error.message,
    });
    return upstreamUnavailable();
  }
}

/** One valid Solana address and one supported currency code, each given exactly once. */
function readQuery(params: URLSearchParams): PortfolioQuery | null {
  const address = onlyValue(params, 'address');
  const currency = onlyValue(params, 'currency');
  if (address === null || !isAddress(address)) return null;
  if (currency === null || !isSupportedCurrency(currency)) return null;
  return { address, currency };
}

function onlyValue(params: URLSearchParams, name: string): string | null {
  const values = params.getAll(name);
  return values.length === 1 ? (values[0] ?? null) : null;
}

async function loadHoldings(
  { address, currency }: PortfolioQuery,
  keys: PortfolioKeys,
  sources: PortfolioSources,
): Promise<Holdings> {
  const [balances, prices, usdRates] = await Promise.all([
    sources.balances(address, keys.helius),
    sources.usdPrices(PRICE_MINTS, keys.jupiter),
    sources.usdRates(),
  ]);
  return buildHoldings(balances, prices, fxQuote(usdRates, currency));
}

function fxQuote(usdRates: UsdRates, currency: CurrencyCode): FxQuote {
  const rate = currency === 'USD' ? 1 : usdRates.rates[currency];
  if (rate === undefined) {
    throw new UpstreamError('frankfurter', 'shape', `no rate for ${currency}`);
  }
  return { currency, rate, date: usdRates.date };
}

function upstreamUnavailable(): Response {
  return Response.json(
    { error: 'upstream_unavailable' },
    { status: 502, headers: { ...NO_STORE, 'Retry-After': String(RETRY_AFTER_SECONDS) } },
  );
}
