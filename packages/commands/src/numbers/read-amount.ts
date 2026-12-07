import { DecimalAmount } from '@voxsol/intents';
import { toAtoms } from './atoms';
import { combineAtoms } from './combine';
import { cmpDec, decToString, ZERO } from './decimal';
import { readNumber } from './point';
import { wordKey } from '../text/key';

/**
 * Why a phrase gives no amount. `ambiguous`: it has two readings ("do-teen",
 * "1,5", "2 lakh 50"). `not_a_number`: a word it does not know, or words
 * that do not make one number. `zero`: nothing to send. `out_of_range`: more
 * digits than an intent's amount holds (20 before the point, 18 after).
 */
export const AMOUNT_FAILURES = ['ambiguous', 'not_a_number', 'zero', 'out_of_range'] as const;
export type AmountFailure = (typeof AMOUNT_FAILURES)[number];

export type AmountReading =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly reason: AmountFailure };

const refuse = (reason: AmountFailure): AmountReading => ({ ok: false, reason });

/**
 * The longest amount read. The longest real one ("एक करोड़ तेईस लाख पैंतालीस
 * हज़ार छह सौ अठहत्तर", or a long decimal said digit by digit) is well under;
 * the caps keep the work, which grows with the square of the words, small.
 */
export const MAX_AMOUNT_LENGTH = 200;
export const MAX_AMOUNT_WORDS = 30;

/** Words, digit runs and hyphens, the way the parser splits a command. */
const PIECES = /\d[\d.,]*\d|\d|\.\d+|[\p{L}\p{M}]+|-/gu;

/** Splits an amount phrase into lookup keys: "1.5k" is "1.5" and "k". */
export function amountKeys(phrase: string): string[] {
  return (wordKey(phrase).match(PIECES) ?? []).map(String);
}

/**
 * Reads the words of one amount, already split into lookup keys, as an
 * exact decimal string that `DecimalAmount` accepts, or says why it can't.
 * Every key must be part of the number: nothing is skipped.
 */
export function readAmountKeys(keys: readonly string[]): AmountReading {
  if (keys.length > MAX_AMOUNT_WORDS) return refuse('not_a_number');
  const atoms = toAtoms(keys);
  if (!atoms.ok) return refuse(atoms.reason);
  const combined = combineAtoms(atoms.atoms);
  if (!combined.ok) return refuse(combined.reason);
  const composed = readNumber(combined.atoms);
  if (!composed.ok) return refuse(composed.reason);
  if (cmpDec(composed.value, ZERO) === 0) return refuse('zero');
  const value = decToString(composed.value);
  return DecimalAmount.safeParse(value).success ? { ok: true, value } : refuse('out_of_range');
}

/**
 * Reads an amount said in words, digits or both, in Hindi, Hinglish or
 * English, as an exact decimal string: "ढाई हज़ार" gives "2500", "1.5k"
 * gives "1500", "saade teen" gives "3.5". Refuses rather than guesses:
 * anything it does not fully consume, or that has two readings.
 */
export function readAmount(phrase: string): AmountReading {
  if (phrase.length > MAX_AMOUNT_LENGTH) return refuse('not_a_number');
  const keys = amountKeys(phrase);
  return keys.length === 0 ? refuse('not_a_number') : readAmountKeys(keys);
}
