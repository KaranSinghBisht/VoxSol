import { contactNameProblem } from '@voxsol/intents/contact-name';
import { tokenize } from '../text/tokenize';
import { isFunctionWord } from './classify';
import { is, isNameWord, type Word } from './roles';

export interface SavedName {
  readonly name: string;
  readonly keys: readonly string[];
}

interface Match {
  readonly saved: SavedName;
  readonly from: number;
}

/** A slot is one place the command names a recipient: before "ko", or after "to" or "send". */
export type Slot =
  | {
      readonly kind: 'contact';
      readonly saved: SavedName;
      readonly from: number;
      /** A trailing "ji" the slot takes up too. */
      readonly extra: readonly number[];
    }
  | { readonly kind: 'unknown' | 'many' };

/** The saved names that pass the contact-name rule, as lookup keys. */
export function savedNames(contacts: readonly string[]): SavedName[] {
  return contacts
    .filter((name) => contactNameProblem(name) === null)
    .map((name) => ({
      name,
      keys: tokenize(name)
        .filter((t) => !t.punct)
        .map((t) => t.key),
    }))
    .filter((saved) => saved.keys.length > 0);
}

const matchesAt = (words: readonly Word[], at: number, keys: readonly string[]): boolean =>
  at >= 0 && keys.every((key, offset) => words[at + offset]?.key === key);

/** The longest saved name whose words end just before `end` (exclusive) or start at `start`. */
function longestSaved(
  words: readonly Word[],
  saved: readonly SavedName[],
  place: { readonly end: number } | { readonly start: number },
): Match | null {
  let best: Match | null = null;
  for (const candidate of saved) {
    const from = 'end' in place ? place.end - candidate.keys.length : place.start;
    const longer = best === null || candidate.keys.length > best.saved.keys.length;
    if (longer && matchesAt(words, from, candidate.keys)) best = { saved: candidate, from };
  }
  return best;
}

/** "bhai, Rahul ko": an honorific that opens the sentence addresses the listener. */
const isVocative = (words: readonly Word[], word: Word): boolean =>
  is(word, 'honorific') && (word.index === 0 || is(words[word.index - 1], 'punct'));

/** Marks that join two names: "Rahul, Priya", "Rahul & Priya", "Rahul/Priya". */
const LIST_MARKS = new Set([',', '&', '/', '+']);

/**
 * "aur", "and", "dono", or a mark with a name beyond it ("Rahul, Priya",
 * "Rahul/Priya"): another person stands next to this one. `beyond` is the
 * word on the far side of the mark; "umm haan, Rahul ko" has none.
 */
const joinsAnother = (word: Word | undefined, beyond: Word | undefined): boolean =>
  is(word, 'conj') ||
  is(word, 'list') ||
  (word !== undefined && LIST_MARKS.has(word.key) && isNameWord(beyond));

/** "ke", "ki", "of": someone else's relative ("Rahul ke papa", "mom of Rahul"). */
const isOf = (word: Word | undefined): boolean => is(word, 'marker') && word.role.which === 'ka';

/** A trailing "ji" is respect, not part of the name: "Mummy ji ko" is Mummy. */
const isJi = (word: Word | undefined): boolean => word?.key === 'ji' || word?.key === 'जी';

/**
 * A saved name that could also be read as grammar: one made only of words
 * like "Sab" or "Me", or one whose first or last word is such a word while
 * the rest is another saved name ("Abhi Sharma" and "Sharma", "Please
 * Rahul" and "Rahul"). "abhi Sharma ko" could mean either.
 */
function readsTwoWays(match: Match, saved: readonly SavedName[]): boolean {
  const { keys } = match.saved;
  if (keys.every(isFunctionWord)) return true;
  const rest = (part: readonly string[]): boolean =>
    part.length > 0 && saved.some((other) => other.keys.join(' ') === part.join(' '));
  const [first = '', ...tail] = keys;
  const head = keys.slice(0, -1);
  return (isFunctionWord(first) && rest(tail)) || (isFunctionWord(keys.at(-1) ?? '') && rest(head));
}

/** What stands just before a matched name decides whether it is the recipient. */
function judgeBefore(
  words: readonly Word[],
  match: Match,
  extra: readonly number[],
  saved: readonly SavedName[],
): Slot {
  if (readsTwoWays(match, saved)) return { kind: 'many' };
  const before = words[match.from - 1];
  if (joinsAnother(before, words[match.from - 2])) return { kind: 'many' };
  if (isOf(before)) return { kind: 'unknown' };
  if (before !== undefined && isNameWord(before) && !isVocative(words, before)) {
    return { kind: 'unknown' };
  }
  return { kind: 'contact', ...match, extra };
}

/** The slot before a "ko" or "ke liye" at `marker`. Null when no name stands there ("SOL ko"). */
export function slotBefore(
  words: readonly Word[],
  saved: readonly SavedName[],
  marker: number,
): Slot | null {
  if (joinsAnother(words[marker - 1], words[marker - 2])) return { kind: 'many' };
  const match = longestSaved(words, saved, { end: marker });
  if (match !== null) return judgeBefore(words, match, [], saved);
  if (isJi(words[marker - 1])) {
    const beforeJi = longestSaved(words, saved, { end: marker - 1 });
    if (beforeJi !== null) return judgeBefore(words, beforeJi, [marker - 1], saved);
  }
  // "bhejo boss ke liye", "yaar ko": a filler where a name should be may be one.
  if (is(words[marker - 1], 'filler')) return { kind: 'many' };
  let at = marker - 1;
  while (isNameWord(words[at]) && !isVocative(words, words[at] as Word)) at -= 1;
  return at === marker - 1 ? null : { kind: 'unknown' };
}

/** The slot after "to" or an English send verb at `at`. Null when no name follows. */
export function slotAfter(
  words: readonly Word[],
  saved: readonly SavedName[],
  at: number,
): Slot | null {
  const match = longestSaved(words, saved, { start: at + 1 });
  if (match === null) return isNameWord(words[at + 1]) ? { kind: 'unknown' } : null;
  if (readsTwoWays(match, saved)) return { kind: 'many' };
  const end = at + 1 + match.saved.keys.length;
  const after = words[end];
  if (joinsAnother(after, words[end + 1])) return { kind: 'many' };
  if (isOf(after)) return { kind: 'unknown' };
  if (isJi(after)) return { kind: 'contact', ...match, extra: [end] };
  return isNameWord(after) ? { kind: 'unknown' } : { kind: 'contact', ...match, extra: [] };
}
