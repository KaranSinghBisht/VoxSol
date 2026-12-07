import { Intent, type UnknownReason } from '@voxsol/intents';
import type { CommandContext } from '../context';
import { hasBidiControl, tokenize } from '../text/tokenize';
import { detectAction } from './actions';
import { mentionsAddress } from './address';
import { classify, isKnownWord } from './classify';
import { isRefused } from './guards';
import { is, type Word } from './roles';
import { namedTokens, parseSend } from './send';
import { parseTrade } from './trade';

/** Longer than any command a person types or says in one go. */
export const MAX_COMMAND_LENGTH = 500;

const unknown = (reason: UnknownReason): Intent => ({ type: 'unknown', reason });

function parsePrice(words: readonly Word[]): Intent {
  if (words.some((word) => is(word, 'other_asset'))) return unknown('unknown_token');
  const [token, ...more] = namedTokens(words);
  if (token === undefined) return unknown('not_understood');
  return more.length > 0 ? unknown('ambiguous') : { type: 'get_price', token };
}

function parseWords(words: readonly Word[], contacts: readonly string[]): Intent {
  if (isRefused(words)) return unknown('unsupported_action');
  const action = detectAction(words);
  switch (action.kind) {
    case 'none':
      return unknown(
        words.some((word) => is(word, 'other_asset')) ? 'unknown_token' : 'not_understood',
      );
    case 'many':
      return unknown('ambiguous');
    case 'cancel':
      return { type: 'cancel' };
    case 'portfolio':
      return { type: 'get_portfolio' };
    case 'price':
      return parsePrice(words);
    case 'send':
      return parseSend(words, contacts);
    case 'trade':
      return parseTrade(words, action.flavor);
  }
}

/**
 * Turns a typed or transcribed command into a typed intent, by rules and
 * with no model: send, swap, quote, price, portfolio and cancel, in Hindi,
 * Hinglish and English. When it is not sure it returns `unknown` with the
 * reason, never a guess. Anything shaped like an address refuses the whole
 * command; the result never holds an address, and is checked with `Intent`
 * before it is returned.
 */
export function parseCommand(text: string, context: CommandContext): Intent {
  if (text.length > MAX_COMMAND_LENGTH || hasBidiControl(text)) return unknown('not_understood');
  if (mentionsAddress(text, isKnownWord)) return unknown('unsupported_action');
  const words = classify(tokenize(text));
  if (!words.some((word) => !is(word, 'punct'))) return unknown('not_understood');
  const parsed = Intent.safeParse(parseWords(words, context.contacts));
  return parsed.success ? parsed.data : unknown('not_understood');
}
