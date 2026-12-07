import { contactNameProblem } from '@voxsol/intents/contact-name';
import { tokenize } from '../text/tokenize';
import { is, isNameWord, type Word } from './roles';

/** Who a send goes to, as far as the command and the address book say. */
export type Recipient =
  | { readonly kind: 'contact'; readonly name: string; readonly indices: ReadonlySet<number> }
  | { readonly kind: 'none' | 'unknown' | 'many' };

interface SavedName {
  readonly name: string;
  readonly keys: readonly string[];
}

/** A slot is one place the command names a recipient: before "ko", or after "to" or "send". */
type Slot =
  | { readonly kind: 'contact'; readonly saved: SavedName; readonly from: number }
  | { readonly kind: 'unknown' | 'many' };

/** English verbs that can take the recipient straight after them: "send Mom 500 rupees". */
const DIRECT_VERBS = new Set(['send', 'pay', 'give', 'transfer']);

/** The saved names that pass the contact-name rule, as lookup keys. */
function savedNames(contacts: readonly string[]): SavedName[] {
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
): { readonly saved: SavedName; readonly from: number } | null {
  let best: { saved: SavedName; from: number } | null = null;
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

/** The slot before a "ko" or "ke liye" at `marker`. Null when no name stands there ("SOL ko"). */
function slotBefore(
  words: readonly Word[],
  saved: readonly SavedName[],
  marker: number,
): Slot | null {
  const match = longestSaved(words, saved, { end: marker });
  if (match !== null) {
    const before = words[match.from - 1];
    if (is(before, 'conj')) return { kind: 'many' };
    if (before !== undefined && isNameWord(before) && !isVocative(words, before)) {
      return { kind: 'unknown' };
    }
    return { kind: 'contact', ...match };
  }
  let at = marker - 1;
  while (isNameWord(words[at]) && !isVocative(words, words[at] as Word)) at -= 1;
  return at === marker - 1 ? null : { kind: 'unknown' };
}

/** The slot after "to" or an English send verb at `at`. Null when no name follows. */
function slotAfter(words: readonly Word[], saved: readonly SavedName[], at: number): Slot | null {
  const match = longestSaved(words, saved, { start: at + 1 });
  if (match !== null) {
    const after = words[at + 1 + match.saved.keys.length];
    return isNameWord(after) ? { kind: 'unknown' } : { kind: 'contact', ...match };
  }
  return isNameWord(words[at + 1]) ? { kind: 'unknown' } : null;
}

function slotsIn(words: readonly Word[], saved: readonly SavedName[]): Slot[] {
  const slots: (Slot | null)[] = [];
  for (const word of words) {
    const marker = is(word, 'marker') ? word.role.which : null;
    if (marker === 'ko' || marker === 'liye') slots.push(slotBefore(words, saved, word.index));
    if (marker === 'to' && word.key === 'to') slots.push(slotAfter(words, saved, word.index));
    if (is(word, 'verb') && DIRECT_VERBS.has(word.key)) {
      slots.push(slotAfter(words, saved, word.index));
    }
  }
  return slots.filter((slot): slot is Slot => slot !== null);
}

/**
 * Finds the recipient: a saved contact named before "ko" ("Mummy ko"),
 * after "to" ("to Ankit") or right after an English send verb ("send Mom").
 * Names match the address book exactly, apart from case: "Mumy" is not
 * "Mummy", "Rahul ji" is not "Rahul", and "मम्मी" is not "Mummy" (names
 * are not transliterated). The longest saved name wins ("Rahul bhai" over
 * "Rahul"). Two different recipients, or "Mummy aur Papa", are `many`.
 */
export function findRecipient(words: readonly Word[], contacts: readonly string[]): Recipient {
  const slots = slotsIn(words, savedNames(contacts));
  if (slots.some((slot) => slot.kind === 'many')) return { kind: 'many' };
  if (slots.some((slot) => slot.kind === 'unknown')) return { kind: 'unknown' };
  const found = slots.flatMap((slot) => (slot.kind === 'contact' ? [slot] : []));
  const names = new Set(found.map((slot) => slot.saved.name));
  const [first] = found;
  if (first === undefined) return { kind: 'none' };
  if (names.size > 1) return { kind: 'many' };
  const indices = new Set(
    found.flatMap((slot) => slot.saved.keys.map((_, offset) => slot.from + offset)),
  );
  return { kind: 'contact', name: first.saved.name, indices };
}
