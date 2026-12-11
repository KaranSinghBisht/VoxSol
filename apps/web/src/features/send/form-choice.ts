import { Amount, type AMOUNT_UNITS } from '@voxsol/intents';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import type { CurrencyCode } from '@/features/portfolio/currencies';
import type { SendChoice } from './approval';
import type { PayableContact } from './command';
import { takesCurrencyAmount } from './rate-bands';

export type AmountUnit = (typeof AMOUNT_UNITS)[number];

/**
 * The units the form offers: the token itself, and for USDC or USDT the
 * user's display currency when an intent can carry it (rupees or US
 * dollars). SOL is sent by its own amount only (rate-bands.ts says why);
 * another display currency gets the token alone.
 */
export function unitsFor(currency: CurrencyCode, token: TokenSymbol): readonly AmountUnit[] {
  if (!takesCurrencyAmount(token)) return ['token'];
  if (currency === 'INR') return ['token', 'inr'];
  if (currency === 'USD') return ['token', 'usd'];
  return ['token'];
}

/**
 * The form's fields as a choice, or null when the amount isn't a plain
 * positive decimal ("0.5", "200"; no commas, signs or exponents) or no
 * contact is picked. Nothing is rounded here: the amount travels as typed.
 */
export function formChoice(
  contact: PayableContact | undefined,
  token: TokenSymbol,
  value: string,
  unit: AmountUnit,
): SendChoice | null {
  if (contact === undefined) return null;
  if (unit !== 'token' && !takesCurrencyAmount(token)) return null;
  const amount = Amount.safeParse({ value: value.trim(), unit });
  return amount.success ? { contact, token, amount: amount.data } : null;
}

/**
 * The units the form offers, plus a prefilled unit the list would otherwise
 * drop. Without that, a rupee amount of SOL would be shown and sent as tokens.
 */
export function unitsOffered(
  currency: CurrencyCode,
  token: TokenSymbol,
  pinned: AmountUnit | null,
): readonly AmountUnit[] {
  const units = unitsFor(currency, token);
  if (pinned === null || units.includes(pinned)) return units;
  return [...units, pinned];
}
