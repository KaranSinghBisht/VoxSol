import type { BookView } from '@/features/contacts/use-address-book';
import type { ActivityEntry } from './contract';
import { counterpartyLabel, type CounterpartyLabel, type KnownContact } from './counterparty';
import { isSmallIncoming } from './dust';

/**
 * The contacts Activity may name: those of a book this browser verified and
 * found usable. Anything else (loading, failed, not available, unusable)
 * gives none, so every address shows masked and every small receive stays
 * hidden.
 */
export function knownContactsOf(view: BookView): readonly KnownContact[] | null {
  if (view.state !== 'verified' || view.book.status !== 'usable') return null;
  return view.book.entries.map(({ name, address }) => ({ name, address }));
}

/** One entry as the list shows it. */
export interface ActivityRow {
  readonly entry: ActivityEntry;
  readonly counterparty: CounterpartyLabel;
}

export interface ActivityRows {
  /** Listed, newest first. */
  readonly shown: readonly ActivityRow[];
  /** Small incoming transfers from addresses outside the book: listed only on a tap. */
  readonly hidden: readonly ActivityRow[];
}

/**
 * Splits the entries into those listed and the small incoming transfers
 * hidden by default (dust.ts): a receive below the thresholds whose sender
 * is not exactly a contact of the verified book. A sender that merely looks
 * like a contact, or none at all, is hidden too. Without a verified book
 * (`null`) no sender is known, so every small receive is hidden. Order is
 * kept in both lists.
 */
export function activityRows(
  entries: readonly ActivityEntry[],
  book: readonly KnownContact[] | null,
): ActivityRows {
  const shown: ActivityRow[] = [];
  const hidden: ActivityRow[] = [];
  for (const entry of entries) {
    const row = { entry, counterparty: counterpartyLabel(entry.counterparty, book) };
    const fromContact = row.counterparty.kind === 'contact';
    if (isSmallIncoming(entry) && !fromContact) hidden.push(row);
    else shown.push(row);
  }
  return { shown, hidden };
}
