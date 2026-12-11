import type { Locale } from 'next-intl';
import { formatTokenAmount } from '@/features/portfolio/display';
import type { PortfolioSnapshot } from '@/features/portfolio/loaded-holdings';

export interface HeldLine {
  readonly symbol: string;
  readonly text: string;
}

/** A balance the screen can show. Zeros are not "still holding". */
function stillHeld(amount: string): boolean {
  return /[1-9]/.test(amount);
}

/**
 * What the portfolio has already loaded, when every amount is known and at
 * least one is not zero. Null until then, and null for an empty wallet, so
 * the sheet does not invent a balance.
 */
export function heldTokens(
  snapshot: PortfolioSnapshot,
  locale: Locale,
): readonly HeldLine[] | null {
  if (snapshot.status !== 'ready') return null;
  const held = snapshot.tokens.filter((token) => stillHeld(token.amount));
  if (held.length === 0) return null;
  return held.map((token) => ({
    symbol: token.symbol,
    text: formatTokenAmount(token.amount, token.symbol, locale),
  }));
}
