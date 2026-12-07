import type { UnknownReason } from '@voxsol/intents';
import { MODAL_WORDS } from '../lexicon/guards';
import { MULTIPLIERS } from '../numbers/lexicon';
import type { Detected } from './actions';
import { is, type Word } from './roles';

/** "pe" or "par" after an amount sets a price: "15000 rupaye pe bech dena". */
const AT_WORDS = new Set(['pe', 'par', 'पे', 'पर']);
const QUESTION_PARTICLES = new Set(['kya', 'क्या', '?']);
const ASKING_MODALS = new Set(['can', 'could', 'should', 'may']);
const FIRST_PERSON = new Set(['i', 'we']);
/** "do I need to send", "do you want to send", "did we send": an opening "do" asks. */
const OPENING_DO = new Set(['do', 'does', 'did']);
const SUBJECTS = new Set(['i', 'you', 'we']);

function opensWithDo(words: readonly Word[]): boolean {
  const first = words.find((word) => !is(word, 'punct'));
  const next = first === undefined ? undefined : words[first.index + 1];
  return first !== undefined && OPENING_DO.has(first.key) && SUBJECTS.has(next?.key ?? '');
}

const isQuote = (action: Detected): boolean => action.kind === 'trade' && action.flavor === 'quote';

const FUND_ACTIONS = new Set(['send', 'buy', 'sell', 'swap']);

/** A verb that would move funds, whatever else the command asks for. */
const movesFunds = (words: readonly Word[]): boolean =>
  words.some(
    (word) => (is(word, 'verb') || is(word, 'subjunctive')) && FUND_ACTIONS.has(word.role.action),
  );

/** A condition or price target: "jab", "agar", "at", "upar", or "pe" right after an amount. */
function setsCondition(words: readonly Word[]): boolean {
  return words.some((word) => {
    if (is(word, 'condition')) return true;
    const before = words[word.index - 1];
    return AT_WORDS.has(word.key) && (is(before, 'amount') || is(before, 'fiat'));
  });
}

/**
 * A question about acting, not an instruction: "bechun kya?", "bhej doon?",
 * "kya main bhej sakta hoon?", "can I send", "...bhejo?".
 */
function asksWhetherToAct(words: readonly Word[]): boolean {
  if (opensWithDo(words)) return true;
  return words.some((word) => {
    const next = words[word.index + 1];
    if (is(word, 'subjunctive') || QUESTION_PARTICLES.has(word.key)) return true;
    if (MODAL_WORDS.has(word.key)) return true;
    return ASKING_MODALS.has(word.key) && FIRST_PERSON.has(next?.key ?? '');
  });
}

/** "bhej do hazaar", "de do sau": the softening "do" or the number two? */
function softenerBeforeMultiplier(words: readonly Word[]): boolean {
  return words.some((word) => {
    const next = words[word.index + 1];
    const softener = is(word, 'particle') && (word.key === 'do' || word.key === 'दो');
    return softener && next !== undefined && MULTIPLIERS.has(next.key);
  });
}

/** "-500", "~500", "like 500", "minus 500", "500 se zyada", "ka double", "lagbhag" (see classify). */
const modifiesAmount = (words: readonly Word[]): boolean =>
  words.some((word) => is(word, 'modifier'));

/**
 * Words that change what a command means, so it must not be carried out as
 * if they were not there. A time other than now, a condition, or a
 * question about sending or trading is something VoxSol does not do
 * (`unsupported_action`); a quote may be conditional ("agar main 1 SOL bechu
 * to kitne USDC milenge"). A modifier on the amount, or a "do" that may be
 * two before a multiplier, leaves the amount unclear (`ambiguous`).
 */
export function meaningProblem(words: readonly Word[], action: Detected): UnknownReason | null {
  if (words.some((word) => is(word, 'timing'))) return 'unsupported_action';
  if (movesFunds(words) && !isQuote(action)) {
    if (setsCondition(words) || asksWhetherToAct(words)) return 'unsupported_action';
  }
  if (modifiesAmount(words) || softenerBeforeMultiplier(words)) return 'ambiguous';
  return null;
}
