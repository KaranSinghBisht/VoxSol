import { Intent, type UnknownReason } from '@voxsol/intents';
import type { CommandContext } from '../context';
import { hasBidiControl, tokenize } from '../text/tokenize';
import { leftoverWord } from './accounting';
import { detectAction, type Detected } from './actions';
import { mentionsAddress } from './address';
import { classify, isKnownWord } from './classify';
import { isRefused } from './guards';
import { meaningProblem } from './meaning';
import { readNegations } from './negation';
import { isRefusal, type Parsed } from './parsed';
import { is, type Word } from './roles';
import { namedTokens, parseSend } from './send';
import { parseTrade } from './trade';

/** Longer than any command a person types or says in one go. */
export const MAX_COMMAND_LENGTH = 500;

const unknown = (reason: UnknownReason): Intent => ({ type: 'unknown', reason });

function parsePrice(words: readonly Word[]): Parsed {
  if (words.some((word) => is(word, 'other_asset'))) return unknown('unknown_token');
  const [first, ...more] = [...namedTokens(words)];
  if (first === undefined) return unknown('not_understood');
  if (more.length > 0) return unknown('ambiguous');
  const [token, at] = first;
  return { intent: { type: 'get_price', token }, used: new Set([at]) };
}

function build(
  words: readonly Word[],
  action: Detected,
  context: CommandContext,
  corrections: ReadonlySet<number>,
): Parsed {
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
      return { intent: { type: 'get_portfolio' }, used: new Set() };
    case 'price':
      return parsePrice(words);
    case 'send':
      return parseSend(words, context.contacts, corrections);
    case 'trade':
      return parseTrade(words, action.flavor, corrections);
  }
}

/** Builds the intent, then refuses it if any word is left over. */
function interpret(
  words: readonly Word[],
  context: CommandContext,
  corrections: ReadonlySet<number>,
): Intent {
  const action = detectAction(words);
  const problem = meaningProblem(words, action);
  if (problem !== null) return unknown(problem);
  const parsed = build(words, action, context, corrections);
  if (isRefusal(parsed)) return parsed;
  return leftoverWord(words, parsed.used, action) === undefined
    ? parsed.intent
    : unknown('not_understood');
}

/**
 * Turns a typed or transcribed command into a typed intent, by rules and
 * with no model: send, swap, quote, price, portfolio and cancel, in Hindi,
 * Hinglish and English. When it is not sure it returns `unknown` with the
 * reason, never a guess. In order: a stop or a negation anywhere cancels;
 * anything shaped like an address, prompt injection, advice or a feature
 * it does not have is refused; a ruled-out token, or a "na" that may say
 * no, is ambiguous; then the
 * command is read, and refused if any word is left over. The result never
 * holds an address and is checked with `Intent` before it is returned.
 */
export function parseCommand(text: string, context: CommandContext): Intent {
  if (text.length > MAX_COMMAND_LENGTH || hasBidiControl(text)) return unknown('not_understood');
  const words = classify(tokenize(text));
  if (!words.some((word) => !is(word, 'punct'))) return unknown('not_understood');
  const negations = readNegations(words);
  if (negations.cancel) return { type: 'cancel' };
  if (mentionsAddress(text, isKnownWord) || isRefused(words)) return unknown('unsupported_action');
  if (negations.excludesToken || negations.unclear) return unknown('ambiguous');
  const parsed = Intent.safeParse(interpret(words, context, negations.corrections));
  return parsed.success ? parsed.data : unknown('not_understood');
}
