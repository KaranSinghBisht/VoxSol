import { TOKENS, tokenForMint } from '@voxsol/intents/tokens';
import { TICKERS, type Ticker } from './tickers';
import type { Language } from './types';

/** Symbol, decimals and spoken names for one mint. Decimals never come from a call. */
export interface RegisteredToken {
  readonly symbol: string;
  readonly decimals: number;
  readonly spoken: Readonly<Record<Language, string>>;
}

/**
 * The only source of symbols and decimals for one describer. `feeMint` is
 * the mint a non-zero network fee and an account-opening deposit are read as.
 */
export interface TokenRegistry {
  readonly feeMint: string;
  find(mint: string): RegisteredToken | null;
}

/**
 * What `registry` says about a mint. Validation refuses an unknown mint before
 * this runs, so the error here only stops a caller that skipped it.
 */
export function registeredToken(registry: TokenRegistry, mint: string): RegisteredToken {
  const token = registry.find(mint);
  if (token === null) throw new RangeError('The mint is not in the token registry.');
  return token;
}

function tokenFromSymbol(symbol: Ticker): RegisteredToken {
  return { symbol, decimals: TOKENS[symbol].decimals, spoken: TICKERS[symbol] };
}

/**
 * The built-in list, read from the bundled token registry on every lookup
 * so the built-in sentences cannot drift from it.
 */
export const DEFAULT_REGISTRY: TokenRegistry = Object.freeze({
  feeMint: TOKENS.SOL.mint,
  find(mint: string): RegisteredToken | null {
    const symbol = tokenForMint(mint);
    return symbol === null ? null : tokenFromSymbol(symbol);
  },
});
