import { contactNameProblem } from '@voxsol/intents/contact-name';
import { tokenize } from '../text/tokenize';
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

/** "aur", "and", "dono", ",": another person stands next to this one. */
const joinsAnother = (word: Word | undefined): boolean =>
  is(word, 'conj') || is(word, 'list') || (word !== undefined && LIST_MARKS.has(word.key));

/** "ke", "ki", "of": someone else's relative ("Rahul ke papa", "mom of Rahul"). */
const isOf = (word: Word | undefined): boolean => is(word, 'marker') && word.role.which === 'ka';

/** A trailing "ji" is respect, not part of the name: "Mummy ji ko" is Mummy. */
const isJi = (word: Word | undefined): boolean => word?.key === 'ji' || word?.key === 'जी';

/** What stands just before a matched name decides whether it is the recipient. */
function judgeBefore(words: readonly Word[], match: Match, extra: readonly number[]): Slot {
  const before = words[match.from - 1];
  if (joinsAnother(before)) return { kind: 'many' };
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
  if (joinsAnother(words[marker - 1])) return { kind: 'many' };
  const match = longestSaved(words, saved, { end: marker });
  if (match !== null) return judgeBefore(words, match, []);
  if (isJi(words[marker - 1])) {
    const beforeJi = longestSaved(words, saved, { end: marker - 1 });
    if (beforeJi !== null) return judgeBefore(words, beforeJi, [marker - 1]);
  }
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
  const end = at + 1 + match.saved.keys.length;
  const after = words[end];
  if (joinsAnother(after) && !is(words[end + 1], 'filler')) return { kind: 'many' };
  if (isOf(after)) return { kind: 'unknown' };
  if (isJi(after)) return { kind: 'contact', ...match, extra: [end] };
  return isNameWord(after) ? { kind: 'unknown' } : { kind: 'contact', ...match, extra: [] };
}
