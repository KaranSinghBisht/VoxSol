import type { Intent, TokenSymbol, UnknownReason } from '@voxsol/intents';
import { findAmount, type AmountSlot } from './amount';
import type { Parsed } from './parsed';
import { findRecipient } from './recipient';
import { is, type Word } from './roles';

/** The stablecoin a rupee or dollar amount is sent in when no token is named. */
export const DEFAULT_SEND_TOKEN: TokenSymbol = 'USDC';

const unknown = (reason: UnknownReason): Intent => ({ type: 'unknown', reason });

/** The tokens a command names, each once, with where each is first named. */
export function namedTokens(words: readonly Word[]): Map<TokenSymbol, number> {
  const named = new Map<TokenSymbol, number>();
  for (const word of words) {
    if (is(word, 'asset') && !named.has(word.role.symbol)) named.set(word.role.symbol, word.index);
  }
  return named;
}

/**
 * The token to send: the one a token amount counts ("0.5 SOL"), the one
 * tied to a rupee amount ("500 rupaye ka SOL"), the only one named, or USDC
 * when none is. Two named tokens are ambiguous.
 */
function sendToken(words: readonly Word[], slot: AmountSlot): TokenSymbol | null {
  const named = [...namedTokens(words).keys()];
  if (named.length > 1) return null;
  return slot.counted ?? slot.tied ?? named[0] ?? DEFAULT_SEND_TOKEN;
}

/** The recipient's words become a name: never a token ("Sol ko") or an amount ("Das ko"). */
const asName = (words: readonly Word[], indices: ReadonlySet<number>): Word[] =>
  words.map((word) => (indices.has(word.index) ? { ...word, role: { kind: 'name' } } : word));

/**
 * A send to a saved contact. Refuses in this order: a token outside the beta
 * (`unknown_token`); two recipients (`ambiguous`); a recipient who is not a
 * saved contact, or none (`unknown_contact`); then the amount's problems.
 * Returns the words it used, so the caller can refuse a command with words
 * left over.
 */
export function parseSend(
  all: readonly Word[],
  contacts: readonly string[],
  corrections: ReadonlySet<number>,
): Parsed {
  if (all.some((word) => is(word, 'other_asset'))) return unknown('unknown_token');
  const recipient = findRecipient(all, contacts);
  if (recipient.kind === 'many') return unknown('ambiguous');
  if (recipient.kind !== 'contact') return unknown('unknown_contact');
  const words = asName(all, recipient.indices);
  const found = findAmount(words, corrections);
  if (!found.ok) return unknown(found.reason);
  const token = sendToken(words, found.slot);
  if (token === null) return unknown('ambiguous');
  const tokenAt = namedTokens(words).get(token);
  const used = new Set([...recipient.indices, ...found.slot.indices]);
  if (tokenAt !== undefined) used.add(tokenAt);
  const intent: Intent = {
    type: 'send',
    contact: recipient.name,
    token,
    amount: found.slot.amount,
  };
  return { intent, used };
}
