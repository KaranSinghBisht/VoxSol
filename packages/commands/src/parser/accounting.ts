import type { Detected } from './actions';
import { is, type RoleKind, type Word } from './roles';

/**
 * Words that may be left over in any command: punctuation, fillers and
 * politeness ("please", "yaar", "abhi"), the particles and light verbs that
 * carry a verb ("bhej do", "kar dijiye", "batao"), markers ("ko", "ka",
 * "to"), money in general ("paise"), possessives ("mera"), and the verbs
 * themselves, which `detectAction` has already read.
 */
const ALWAYS_FREE: ReadonlySet<RoleKind> = new Set([
  'punct',
  'filler',
  'particle',
  'light',
  'marker',
  'money',
  'possessive',
  'coin',
  'verb',
]);

/** What else a read-only question or a quote may leave over. */
const FREE_BY_ACTION: Readonly<Partial<Record<Detected['kind'], ReadonlySet<RoleKind>>>> = {
  portfolio: new Set(['question', 'asset', 'all', 'vague']),
  price: new Set(['question']),
};
const FREE_IN_QUOTE: ReadonlySet<RoleKind> = new Set(['question', 'condition', 'subjunctive']);

/** An honorific that opens or closes the sentence addresses the listener: "bhai, ...", "... yaar". */
function isVocative(words: readonly Word[], word: Word): boolean {
  if (!is(word, 'honorific')) return false;
  const before = words[word.index - 1];
  const after = words[word.index + 1];
  return before === undefined || is(before, 'punct') || after === undefined || is(after, 'punct');
}

/**
 * The first word the intent does not account for, if any. Every word must
 * have a role the grammar lets go unused, or have been used to build the
 * intent: a word left over may change what the command means ("Rahul ke
 * papa", "kal", "trading at"), so the command is refused rather than read
 * without it.
 */
export function leftoverWord(
  words: readonly Word[],
  used: ReadonlySet<number>,
  action: Detected,
): Word | undefined {
  const quote = action.kind === 'trade' && action.flavor === 'quote';
  const extra = quote ? FREE_IN_QUOTE : (FREE_BY_ACTION[action.kind] ?? new Set<RoleKind>());
  return words.find(
    (word) =>
      !used.has(word.index) &&
      !ALWAYS_FREE.has(word.role.kind) &&
      !extra.has(word.role.kind) &&
      !isVocative(words, word),
  );
}
