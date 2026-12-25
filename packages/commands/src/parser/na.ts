import { PARTICLES_AFTER_STEM } from '../lexicon/actions';
import { is, isNameWord, type Word } from './roles';

/**
 * What "na" does. `negates`: it says no ("na bhejo", "transfer na karo").
 * `softens`: it asks nicely ("bhejo na", "Rahul ko na, das USDC bhej de").
 * `unclear`: it could be either ("bhejna na"), so the command is asked about
 * and never carried out.
 */
export type NaReading = 'negates' | 'softens' | 'unclear';

const NA = new Set(['na', 'naa', 'ना', 'न']);

export const isNa = (word: Word | undefined): boolean => NA.has(word?.key ?? '');

/** "na hi": not even, wherever it stands ("Rahul ko na hi 5 USDC bhejo"). */
const EVEN = new Set(['hi', 'hee', 'ही']);

/** "bhejna", "dena", "karne": not an order, so a "na" after it may take it back. */
const INFINITIVE = /(?:na|ne|ना|ने)$/u;

/** "na do" is "don't give" more often than "na" and the number two ("Rahul ko na do SOL bhejo"). */
const TWO_OR_GIVE = new Set(['do', 'दो']);

/** Loan verbs that "karo" completes: in "transfer na Rahul ko 5 USDC karo" the order comes last. */
const TAKES_KARO = new Set([
  'send',
  'transfer',
  'pay',
  'buy',
  'purchase',
  'sell',
  'swap',
  'convert',
  'exchange',
  'change',
  'ट्रांसफर',
  'सेंड',
  'स्वैप',
  'कन्वर्ट',
]);

/** Markers and pronouns a spoken "na" leans on: "Rahul ko na, ...", "mujhe na ...". */
const TOPIC_MARKERS = new Set(['ko', 'se', 'mein', 'liye']);
const TOPIC_PRONOUNS = new Set(['mujhe', 'main', 'मुझे', 'मैं']);

const isVerbal = (word: Word | undefined): boolean =>
  is(word, 'verb') || is(word, 'subjunctive') || is(word, 'light') || is(word, 'particle');

const isEmpty = (word: Word): boolean => is(word, 'filler') || is(word, 'punct');

/** The first word after `at` that is not a filler or punctuation: "na abhi bhejo", "na hi bhejo". */
const nextContent = (words: readonly Word[], at: number): Word | undefined =>
  words.find((word) => word.index > at && !isEmpty(word));

const verbFollows = (words: readonly Word[], at: number): boolean =>
  words.some((word) => word.index > at && isVerbal(word));

/** "na Rahul ko 5 USDC bhejo", "please na ...": it opens the command, as "no" does. */
const opens = (words: readonly Word[], at: number): boolean =>
  words.every((word) => word.index >= at || isEmpty(word) || is(word, 'honorific'));

/** "bhej na dena", "bhej na do 5 USDC": it splits a stem from its particle. */
const splitsVerb = (before: Word | undefined, after: Word | undefined): boolean =>
  (is(before, 'verb') || is(before, 'light')) &&
  before.role.stem &&
  PARTICLES_AFTER_STEM.has(after?.key ?? '');

/** After a finished order: "bhejo na", "bhej do na", "transfer karo na", "kitna milega na". */
function afterOrder(words: readonly Word[], at: number): NaReading {
  const before = words[at - 1];
  const after = words[at + 1];
  if (INFINITIVE.test(before?.key ?? '')) return 'unclear';
  // "bhejo na ki becho": rather than.
  if (is(after, 'marker') && after.role.which === 'ka') return 'unclear';
  const orderComesLast = words.some((word) => word.index > at && is(word, 'light'));
  return TAKES_KARO.has(before?.key ?? '') && orderComesLast ? 'unclear' : 'softens';
}

/** "Rahul ko na 5 USDC bhejo": a pause after the topic, with the order still to come. */
function afterTopic(words: readonly Word[], at: number): boolean {
  const before = words[at - 1];
  return is(before, 'marker') && TOPIC_MARKERS.has(before.role.which) && verbFollows(words, at);
}

/** "send 5 USDC to Na Li": part of a name. */
const inName = (words: readonly Word[], at: number): boolean =>
  words[at - 1]?.key === 'to' && isNameWord(words[at + 1]);

function readOne(words: readonly Word[], at: number): NaReading {
  const before = words[at - 1];
  const next = nextContent(words, at);
  if (isNa(before) || isNa(words[at + 1]) || EVEN.has(words[at + 1]?.key ?? '')) return 'negates';
  if (isVerbal(next) || splitsVerb(before, words[at + 1])) return 'negates';
  if (TWO_OR_GIVE.has(words[at + 1]?.key ?? '')) return 'unclear';
  if (TOPIC_PRONOUNS.has(before?.key ?? '')) return verbFollows(words, at) ? 'softens' : 'unclear';
  if (opens(words, at)) return verbFollows(words, at) ? 'negates' : 'unclear';
  if (isVerbal(before) || is(before, 'question')) return afterOrder(words, at);
  return afterTopic(words, at) || inName(words, at) ? 'softens' : 'unclear';
}

/**
 * Reads every "na" in the command, or null if there is none. Only the places
 * where Hindi softens with it let the command through; anywhere else it says
 * no or is unclear. Two of them with more to come after the second may be
 * "neither ... nor" ("Rahul ko na SOL bhejo na USDC"), so that is unclear.
 */
export function readNa(words: readonly Word[]): NaReading | null {
  const all = words.filter(isNa);
  const last = all.at(-1);
  if (last === undefined) return null;
  const readings = all.map((word) => readOne(words, word.index));
  if (readings.includes('negates')) return 'negates';
  const neither = all.length > 1 && nextContent(words, last.index) !== undefined;
  return neither || readings.includes('unclear') ? 'unclear' : 'softens';
}
