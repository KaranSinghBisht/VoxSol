import type { TokenSymbol } from '@voxsol/intents/tokens';
import type { Valuation } from '@voxsol/spoken-preview';
import type { CurrencyCode } from '@/features/portfolio/currencies';
import { ALLOWANCE_TOKENS } from './constants';

/** What the portfolio says one token is worth, in the currency it shows. */
export interface PriceBook {
  readonly currency: CurrencyCode;
  price(symbol: TokenSymbol): number | null;
}

interface PricedTokens {
  readonly currency: CurrencyCode;
  readonly tokens: readonly { readonly symbol: TokenSymbol; readonly price: number | null }[];
}

/** The prices as they are now. A later refresh of the portfolio does not change this book. */
export function bookOf({ currency, tokens }: PricedTokens): PriceBook {
  return {
    currency,
    price: (symbol) => tokens.find((token) => token.symbol === symbol)?.price ?? null,
  };
}

/** What an amount is worth at those prices, in their currency. An estimate, for a sheet to say "about". */
export function worthOf(mint: string, baseUnits: bigint, book: PriceBook | null): number | null {
  const token = ALLOWANCE_TOKENS.find((item) => item.mint === mint);
  const price = token === undefined || book === null ? null : book.price(token.symbol);
  if (token === undefined || price === null) return null;
  const amount = (Number(baseUnits) / 10 ** token.decimals) * price;
  return Number.isFinite(amount) ? amount : null;
}

/** The same for a preview's sentence, which knows rupees only. */
export function rupeeWorth(
  mint: string,
  baseUnits: bigint,
  book: PriceBook | null,
): Valuation | null {
  if (book?.currency !== 'INR') return null;
  const amount = worthOf(mint, baseUnits, book);
  return amount === null ? null : { amount, currency: 'INR' };
}
