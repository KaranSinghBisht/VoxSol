import type { Locale } from 'next-intl';
import { formatTokenAmount } from '@/features/portfolio/display';
import type { LoadedToken, PortfolioSnapshot } from '@/features/portfolio/loaded-holdings';

export interface HeldLine {
  readonly symbol: string;
  readonly text: string;
  /** Whether it is in the AI allowance, from where it has to come home first. */
  readonly inAllowance: boolean;
}

/** A balance the screen can show. Zeros are not "still holding". */
function stillHeld(amount: string): boolean {
  return /[1-9]/.test(amount);
}

/**
 * What the portfolio has already loaded, when every amount is known and at
 * least one is not zero: the wallet's, then the AI allowance's, which is the
 * easiest to forget. Null until then, and null when nothing is held, so the
 * sheet does not invent a balance.
 */
export function heldTokens(
  snapshot: PortfolioSnapshot,
  locale: Locale,
): readonly HeldLine[] | null {
  if (snapshot.status !== 'ready') return null;
  const lines = (tokens: readonly LoadedToken[], inAllowance: boolean): HeldLine[] =>
    tokens
      .filter((token) => stillHeld(token.amount))
      .map(({ symbol, amount }) => ({
        symbol,
        text: formatTokenAmount(amount, symbol, locale),
        inAllowance,
      }));
  const held = [...lines(snapshot.tokens, false), ...lines(snapshot.allowance, true)];
  return held.length === 0 ? null : held;
}
