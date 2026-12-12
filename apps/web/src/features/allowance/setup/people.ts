import type { BookEntry } from '@/features/contacts/verify-book';
import type { BookView } from '@/features/contacts/use-address-book';

/** Verified contacts that can be paid. A set-aside row is shown in the book and is not offered here. */
export function payableContacts(view: BookView): readonly BookEntry[] {
  if (view.state !== 'verified' || view.book.status !== 'usable') return [];
  return view.book.entries.filter((entry) => entry.setAside === null);
}

export function chosenContacts(
  entries: readonly BookEntry[],
  selected: readonly string[],
): BookEntry[] {
  const chosen: BookEntry[] = [];
  for (const address of selected) {
    const entry = entries.find((item) => item.address === address);
    if (entry !== undefined) chosen.push(entry);
  }
  return chosen;
}
