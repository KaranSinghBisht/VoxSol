import type { CurrencyCode } from './currencies';

/** The portfolio query. The wallet is the signed-in user's, never a parameter. */
export function holdingsQuery(currency: CurrencyCode): string {
  return new URLSearchParams({ currency }).toString();
}
