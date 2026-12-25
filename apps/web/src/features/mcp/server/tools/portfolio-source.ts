import 'server-only';
import type { Address } from '@solana/kit';
import { TOKEN_SYMBOLS } from '@voxsol/intents';
import type { EnvSource } from '@/features/auth/public-env';
import type { CurrencyCode } from '@/features/portfolio/currencies';
import { buildHoldings, buildUnpricedHoldings, type FxQuote } from '@/features/portfolio/holdings';
import { readPortfolioKeys } from '@/features/portfolio/server/env';
import { LIVE_SOURCES, type PortfolioSources } from '@/features/portfolio/server/sources';
import { UpstreamError } from '@/features/portfolio/server/upstream';
import { TOKENS } from '@/features/portfolio/tokens';
import { logServerError, type ServerLog } from '@/observability/server-log';
import type { ToolHoldings } from './tool-kit';

/** Why the tool can't read balances: the Helius key isn't usable here. */
export class PortfolioNotConfigured extends Error {
  override readonly name = 'PortfolioNotConfigured';
}

const PRICE_MINTS = TOKEN_SYMBOLS.map((symbol) => TOKENS[symbol].mint);

/** A dollar is a dollar: USD needs no rate, as on the portfolio screen. */
async function fxQuote(currency: CurrencyCode, sources: PortfolioSources): Promise<FxQuote> {
  if (currency === 'USD') return { currency, rate: 1, date: null };
  const usdRates = await sources.usdRates();
  const rate = usdRates.rates[currency];
  if (rate === undefined) throw new UpstreamError('frankfurter', 'shape', 'no rate for currency');
  return { currency, rate, date: usdRates.date };
}

/**
 * The same holdings GET /api/portfolio serves, from the same cached
 * sources, for the token's user's own wallet (the portfolio handler keeps
 * its own copy of these steps private; this is the smallest interface the
 * tool needs from that lane). Balances failing fails the call; prices
 * failing gives the balances unpriced, as the screen shows them, and is
 * logged by its fixed names, never its message.
 */
export async function loadToolHoldings(
  wallet: string,
  currency: CurrencyCode,
  env: EnvSource,
  sources: PortfolioSources = LIVE_SOURCES,
  log: ServerLog = logServerError,
): Promise<ToolHoldings> {
  const keys = readPortfolioKeys(env);
  if (!keys.ok) throw new PortfolioNotConfigured();
  const balances = await sources.balances(wallet as Address, keys.keys.helius);
  const jupiter = keys.keys.jupiter;
  let holdings = buildUnpricedHoldings(balances, currency);
  let perUsd: number | null = null;
  if (jupiter !== null) {
    try {
      const [prices, fx] = await Promise.all([
        sources.usdPrices(PRICE_MINTS, jupiter),
        fxQuote(currency, sources),
      ]);
      holdings = buildHoldings(balances, prices, fx);
      perUsd = fx.rate;
    } catch (error) {
      if (!(error instanceof UpstreamError)) throw error;
      log('mcp.prices_unavailable', { source: error.source, failure: error.failure });
    }
  }
  return {
    ...holdings,
    asOf: new Date(balances.fetchedAt ?? Date.now()).toISOString(),
    perUsd,
  };
}
