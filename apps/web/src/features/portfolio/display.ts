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

/** How wide the wide face sets each of these, in ems. Everything else is a letter or a sign. */
const NARROW: Readonly<Record<string, number>> = {
  ',': 0.25,
  '.': 0.25,
  ' ': 0.3,
  '\u00a0': 0.3,
  '\u202f': 0.3,
  '₹': 0.55,
};

/**
 * How wide the wide face sets a money figure, in ems, and never under: its
 * digits are up to one em. The total is sized by this, so it fills its card
 * and never breaks inside a number.
 */
export function wideEms(figure: string): number {
  return Array.from(figure).reduce(
    (ems, each) => ems + (/\d/.test(each) ? 1 : (NARROW[each] ?? 1.35)),
    0,
  );
}

/**
 * When balances were read, for "Updated {time}": the time alone if that was
 * today, and the date with it otherwise, so balances left on screen
 * overnight can't pass for today's.
 */
export function formatReadTime(readAt: number, now: number, uiLocale: Locale): string {
  const sameDay = new Date(readAt).toDateString() === new Date(now).toDateString();
  const style: Intl.DateTimeFormatOptions = sameDay
    ? { timeStyle: 'short' }
    : { dateStyle: 'medium', timeStyle: 'short' };
  return new Intl.DateTimeFormat(uiLocale, style).format(readAt);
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
