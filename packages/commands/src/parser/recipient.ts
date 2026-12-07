import { savedNames, slotAfter, slotBefore, type SavedName, type Slot } from './recipient-slots';
import { is, type Word } from './roles';

/** Who a send goes to, as far as the command and the address book say. */
export type Recipient =
  | { readonly kind: 'contact'; readonly name: string; readonly indices: ReadonlySet<number> }
  | { readonly kind: 'none' | 'unknown' | 'many' };

/** English verbs that can take the recipient straight after them: "send Mom 500 rupees". */
const DIRECT_VERBS = new Set(['send', 'pay', 'give', 'transfer']);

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
 * Names match the address book exactly, apart from case and a trailing
 * "ji": "Mumy" is not "Mummy", "Rahul bhai" is not "Rahul", and "मम्मी" is
 * not "Mummy" (names are not transliterated). The longest saved name wins
 * ("Rahul bhai" over "Rahul"). Someone else's relative ("Rahul ke papa",
 * "mom of Rahul") is `unknown`; two people ("Mummy aur Papa", "Rahul,
 * Priya", "to Rahul and Priya") are `many`.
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
    found.flatMap((slot) => [
      ...slot.saved.keys.map((_, offset) => slot.from + offset),
      ...slot.extra,
    ]),
  );
  return { kind: 'contact', name: first.saved.name, indices };
}
