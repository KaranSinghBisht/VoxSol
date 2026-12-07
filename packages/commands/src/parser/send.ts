import type { Intent, TokenSymbol } from '@voxsol/intents';
import { findAmount, type AmountSlot } from './amount';
import { findRecipient } from './recipient';
import { is, type Word } from './roles';

/** The stablecoin a rupee or dollar amount is sent in when no token is named. */
export const DEFAULT_SEND_TOKEN: TokenSymbol = 'USDC';

const unknown = (reason: Extract<Intent, { type: 'unknown' }>['reason']): Intent => ({
  type: 'unknown',
  reason,
});

/** The tokens a command names, each once. */
export function namedTokens(words: readonly Word[]): TokenSymbol[] {
  return [...new Set(words.flatMap((word) => (is(word, 'asset') ? [word.role.symbol] : [])))];
}

/**
 * The token to send: the one a token amount counts ("0.5 SOL"), or the one
 * tied to a rupee amount ("500 rupaye ka SOL"), or the only one named, or
 * USDC when none is. Two named tokens are ambiguous.
 */
function sendToken(words: readonly Word[], slot: AmountSlot): TokenSymbol | null {
  const named = namedTokens(words);
  if (named.length > 1) return null;
  return slot.asset ?? named[0] ?? DEFAULT_SEND_TOKEN;
}

/**
 * A send to a saved contact. Refuses in this order: a token outside the beta
 * (`unknown_token`); two recipients (`ambiguous`); a recipient who is not a
 * saved contact, or none (`unknown_contact`); then the amount's problems.
 */
export function parseSend(words: readonly Word[], contacts: readonly string[]): Intent {
  if (words.some((word) => is(word, 'other_asset'))) return unknown('unknown_token');
  const recipient = findRecipient(words, contacts);
  if (recipient.kind === 'many') return unknown('ambiguous');
  if (recipient.kind !== 'contact') return unknown('unknown_contact');
  const found = findAmount(words, recipient.indices);
  if (!found.ok) return unknown(found.reason);
  const token = sendToken(words, found.slot);
  if (token === null) return unknown('ambiguous');
  return { type: 'send', contact: recipient.name, token, amount: found.slot.amount };
}
