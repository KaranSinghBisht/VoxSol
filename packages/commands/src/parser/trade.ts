import type { Intent, UnknownReason } from '@voxsol/intents';
import type { Flavor } from './actions';
import { findAmount, type AmountSlot } from './amount';
import type { Parsed } from './parsed';
import { is, isNameWord, type Word } from './roles';
import { direction, firstMentions } from './trade-direction';

export { DEFAULT_COUNTER } from './trade-direction';

const unknown = (reason: UnknownReason): Intent => ({ type: 'unknown', reason });

/** Markers that put a person on one side of a trade: "Rahul se", "Rahul ko", "from Rahul". */
const PERSON_MARKERS = new Set(['se', 'ko', 'to', 'with', 'liye']);

/** "Rahul se SOL le lo": trades go through Jupiter, never with a person. */
function hasPerson(words: readonly Word[]): boolean {
  return words.some((word) => {
    const vocative =
      is(word, 'honorific') && (word.index === 0 || is(words[word.index - 1], 'punct'));
    if (!isNameWord(word) || vocative) return false;
    const next = words[word.index + 1];
    const before = words[word.index - 1];
    const marked = (w: Word | undefined): boolean =>
      is(w, 'marker') && PERSON_MARKERS.has(w.role.which);
    return marked(next) || marked(before);
  });
}

/**
 * Rupees or dollars as one side of a trade, which the wallet cannot hold:
 * a currency word that is not the amount's unit ("1 SOL ko rupaye mein
 * badlo", "sell 1 SOL for rupees"), a rupee amount followed by "to" or
 * "mein" ("convert 500 rupees to USDC"), or a rupee amount swapped with
 * no token tied to it. A quote may ask "500 rupaye mein kitna SOL".
 */
function fiatIsASide(words: readonly Word[], slot: AmountSlot, flavor: Flavor): boolean {
  if (words.some((word) => is(word, 'fiat') && !slot.indices.has(word.index))) return true;
  if (flavor === 'quote' || slot.amount.unit === 'token') return false;
  return slot.fiatAsSide || (flavor === 'swap' && slot.tied === null);
}

/** Every word of the two traded tokens, wherever they are named. */
function tokenWords(words: readonly Word[], trade: { from: string; to: string }): number[] {
  return words.flatMap((word) =>
    is(word, 'asset') && (word.role.symbol === trade.from || word.role.symbol === trade.to)
      ? [word.index]
      : [],
  );
}

/**
 * A swap, or a quote for one. Refuses in this order: a token outside the
 * beta (`unknown_token`); a person on one side, or rupees as one side
 * (`unsupported_action`); the amount's problems; no token named
 * (`not_understood`); no telling which token is paid (`ambiguous`); and a
 * token amount on the side that is received ("2 SOL kharido", "sell 50
 * USDC worth of SOL"), which the intent cannot carry (`unsupported_action`).
 */
export function parseTrade(
  words: readonly Word[],
  flavor: Flavor,
  corrections: ReadonlySet<number>,
): Parsed {
  if (words.some((word) => is(word, 'other_asset'))) return unknown('unknown_token');
  if (hasPerson(words)) return unknown('unsupported_action');
  const found = findAmount(words, corrections);
  if (!found.ok) return unknown(found.reason);
  const { slot } = found;
  if (fiatIsASide(words, slot, flavor)) return unknown('unsupported_action');
  if (firstMentions(words).length === 0) return unknown('not_understood');
  const trade = direction(words, slot, flavor);
  if (trade === null) return unknown('ambiguous');
  if (trade.from === trade.to) return unknown('not_understood');
  if (slot.counted !== null && slot.counted !== trade.from) return unknown('unsupported_action');
  const intent: Intent = {
    type: flavor === 'quote' ? 'quote' : 'swap',
    ...trade,
    amount: slot.amount,
  };
  return { intent, used: new Set([...slot.indices, ...tokenWords(words, trade)]) };
}
