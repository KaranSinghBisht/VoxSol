import type { TokenSymbol } from '@voxsol/intents';
import type { Locale } from 'next-intl';
import type { DecimalString } from './holdings';
import { TOKENS } from './tokens';

/**
 * A token amount with the UI's digit grouping, to the token's last decimal:
 * "1,234.56789" in English, "12,34,567.5" in Hindi. The amount stays a
 * decimal string, which Intl.NumberFormat formats without rounding through a
 * float, so a large balance keeps every digit.
 */
export function formatTokenAmount(
  amount: DecimalString,
  symbol: TokenSymbol,
  uiLocale: Locale,
): string {
  const { decimals } = TOKENS[symbol];
  return new Intl.NumberFormat(uiLocale, { maximumFractionDigits: decimals }).format(amount);
}

export type ChangeDirection = 'up' | 'down' | 'flat';

export interface ChangeSummary {
  readonly direction: ChangeDirection;
  /** The size of the change, formatted: "2.1%". */
  readonly percent: string;
}

/**
 * A 24-hour change for display, to one decimal place. A change that rounds
 * to 0.0% reads as flat, so the words never say "Up 0.0%".
 */
export function describeChange(changePct: number, uiLocale: Locale): ChangeSummary {
  const rounded = Math.round(Math.abs(changePct) * 10) / 10;
  const percent = new Intl.NumberFormat(uiLocale, {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(rounded / 100);
  if (rounded === 0) return { direction: 'flat', percent };
  return { direction: changePct > 0 ? 'up' : 'down', percent };
}
