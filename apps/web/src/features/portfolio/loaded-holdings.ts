import type { TokenSymbol } from '@voxsol/intents';
import type { CurrencyCode } from './currencies';
import type { DecimalString, Holdings } from './holdings';
import type { PortfolioView } from './portfolio-view';

/** One loaded token, enough to answer a balance or a price without asking again. */
export interface LoadedToken {
  readonly symbol: TokenSymbol;
  readonly amount: DecimalString;
  readonly price: number | null;
}

/** What the portfolio card has already shown. Pending until that card has holdings. */
export type PortfolioSnapshot =
  | { readonly status: 'pending' }
  | {
      readonly status: 'ready';
      readonly currency: CurrencyCode;
      readonly pricesUnavailable: boolean;
      /** What the wallet itself holds. */
      readonly tokens: readonly LoadedToken[];
      /** What the AI allowance is known to hold: empty when there is none, or it couldn't be read. */
      readonly allowance: readonly LoadedToken[];
    };

const PENDING: PortfolioSnapshot = { status: 'pending' };

let current: PortfolioSnapshot = PENDING;
const listeners = new Set<() => void>();

/** The portfolio card publishes the view it already loaded. Asking again would be a new request. */
export function publishPortfolio(next: PortfolioSnapshot): void {
  current = next;
  for (const listener of listeners) listener();
}

export function subscribePortfolio(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function portfolioSnapshot(): PortfolioSnapshot {
  return current;
}

/** The server render has no portfolio. The first client render matches it. */
export function portfolioServerSnapshot(): PortfolioSnapshot {
  return PENDING;
}

/** Ready and refreshing both have holdings on screen. Anything else has not loaded. */
export function snapshotOf(view: PortfolioView): PortfolioSnapshot {
  if (view.state !== 'ready' && view.state !== 'refreshing') return PENDING;
  const { currency, pricesUnavailable, tokens, allowance } = view.holdings;
  return {
    status: 'ready',
    currency,
    pricesUnavailable,
    tokens: tokens.map(loadedToken),
    allowance: allowance.state === 'held' ? allowance.tokens.map(loadedToken) : [],
  };
}

function loadedToken(token: Holdings['tokens'][number]): LoadedToken {
  return { symbol: token.symbol, amount: token.amount, price: token.price };
}
