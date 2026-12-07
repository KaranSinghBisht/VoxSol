import { Amount, type AMOUNT_UNITS } from '@voxsol/intents';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import type { CurrencyCode } from '@/features/portfolio/currencies';
import type { SendChoice } from './approval';
import type { PayableContact } from './command';

export type AmountUnit = (typeof AMOUNT_UNITS)[number];

/**
 * The units the form offers: the token itself, and the user's display
 * currency when an intent can carry it (rupees or US dollars). Another
 * display currency gets the token alone; a command can still say rupees.
 */
export function unitsFor(currency: CurrencyCode): readonly AmountUnit[] {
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
  const amount = Amount.safeParse({ value: value.trim(), unit });
  return amount.success ? { contact, token, amount: amount.data } : null;
}
