import { readNa } from './na';
import { is, type Word } from './roles';

/**
 * What the negations in a command do. `cancel`: one negates the action, or
 * a cancel word is there ("mat bhejo", "bhejne ki zarurat nahi", "don't
 * send", "ruko"). `excludes_token`: one rules a token out ("USDT mein nahi",
 * "par tether mat"). `unclear`: a "na" that may negate or only soften
 * ("bhejna na"). `corrections`: the negations that take back an amount
 * ("50 nahi, 15"), which leave the action standing.
 */
export interface NegationReading {
  readonly cancel: boolean;
  readonly excludesToken: boolean;
  readonly unclear: boolean;
  readonly corrections: ReadonlySet<number>;
}

/** Glue between a token and the negation that rules it out: "USDT mein nahi", "SOL wale nahi". */
const GLUE = new Set(['mein', 'me', 'में', 'wale', 'wala', 'wali', 'वाले', 'वाला', 'in', 'par', 'पर']);

const content = (word: Word | undefined): boolean =>
  word !== undefined && !is(word, 'punct') && !GLUE.has(word.key);

/** The nearest word in direction `step` that is not punctuation or glue. */
function nearest(words: readonly Word[], at: number, step: 1 | -1): Word | undefined {
  let word = words[at + step];
  while (word !== undefined && !content(word)) word = words[word.index + step];
  return word;
}

const isVerb = (word: Word | undefined): boolean => is(word, 'verb') || is(word, 'subjunctive');

/** "nahi" or "not" between two amounts takes the first one back: "50 nahi, 15", "not 50, 15". */
function takesAmountBack(words: readonly Word[], at: number): boolean {
  const before = nearest(words, at, -1);
  const after = nearest(words, at, 1);
  const amountLater = words.some((word) => word.index > at && is(word, 'amount'));
  if (is(before, 'amount') && is(after, 'amount')) return true;
  return words[at]?.key === 'not' && is(after, 'amount') && amountLater && !is(before, 'amount');
}

/** A negation next to a token and not next to a verb: "USDT mein nahi", "par tether mat", "not in USDT". */
function rulesOutToken(words: readonly Word[], at: number): boolean {
  if (isVerb(words[at - 1]) || isVerb(words[at + 1])) return false;
  const before = nearest(words, at, -1);
  const after = nearest(words, at, 1);
  return is(before, 'asset') || is(after, 'asset') || is(before, 'other_asset');
}

/** "bhejun ya nahi?", "send or not": the negation offers a choice; the sentence is a question. */
const OR = new Set(['ya', 'या', 'or']);

const negates = (words: readonly Word[], word: Word): boolean =>
  is(word, 'neg') && !OR.has(words[word.index - 1]?.key ?? '');

/**
 * Reads every negation in the command. A negation anywhere that neither
 * takes back an amount nor rules out a token negates the action: the
 * command becomes a cancel, never an action. "na" is read by `readNa`.
 */
export function readNegations(words: readonly Word[]): NegationReading {
  const corrections = new Set<number>();
  const na = readNa(words);
  const stops = words.some((word) => is(word, 'verb') && word.role.action === 'cancel');
  let cancel = stops || na === 'negates';
  let excludesToken = false;
  for (const word of words) {
    if (!negates(words, word)) continue;
    if (takesAmountBack(words, word.index)) corrections.add(word.index);
    else if (rulesOutToken(words, word.index)) excludesToken = true;
    else cancel = true;
  }
  return { cancel, excludesToken, unclear: na === 'unclear', corrections };
}
