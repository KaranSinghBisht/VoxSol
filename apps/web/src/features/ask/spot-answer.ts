import type { Intent, TokenSymbol } from '@voxsol/intents';
import type { CurrencyCode } from '@/features/portfolio/currencies';
import type { DecimalString } from '@/features/portfolio/holdings';
import type { PortfolioSnapshot } from '@/features/portfolio/loaded-holdings';

export type SpotAnswer =
  | { readonly kind: 'none' }
  | { readonly kind: 'not-loaded' }
  | {
      readonly kind: 'balance';
      readonly lines: readonly { readonly symbol: TokenSymbol; readonly amount: DecimalString }[];
    }
  | {
      readonly kind: 'price';
      readonly symbol: string;
      readonly price: number | null;
      readonly currency: CurrencyCode;
    };

/**
 * A balance or a price from the portfolio already on screen. Anything else
 * is none: a send or a swap is handed off, and a quote is only shown as words.
 * A portfolio that has not loaded is said so, and never fetched from here.
 */
export function spotAnswer(intent: Intent, loaded: PortfolioSnapshot): SpotAnswer {
  if (intent.type !== 'get_portfolio' && intent.type !== 'get_price') return { kind: 'none' };
  if (loaded.status !== 'ready') return { kind: 'not-loaded' };
  if (intent.type === 'get_portfolio') {
    return {
      kind: 'balance',
      lines: loaded.tokens.map((token) => ({ symbol: token.symbol, amount: token.amount })),
    };
  }
  const holding = loaded.tokens.find((token) => token.symbol === intent.token);
  return {
    kind: 'price',
    symbol: intent.token,
    price: holding?.price ?? null,
    currency: loaded.currency,
  };
}
