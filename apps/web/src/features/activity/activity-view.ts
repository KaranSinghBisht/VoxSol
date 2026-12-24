import type { BookView } from '@/features/contacts/use-address-book';
import { explorerUrl } from './activity-format';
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
  /** The explorer's page for it, or null where that page would show a stranger's address. */
  readonly link: string | null;
}

export interface ActivityRows {
  /** Listed, newest first. */
  readonly shown: readonly ActivityRow[];
  /** Small incoming transfers from addresses outside the book: listed only on a tap. */
  readonly hidden: readonly ActivityRow[];
}

/**
 * Whether the explorer may be linked: it shows every address in the
 * transaction in full, with a copy button. So only for the user's own
 * transactions (sends, swaps, moves to and from their AI allowance, what
 * the AI spent, and what left the wallet outside VoxSol) and for receives
 * from a contact the verified book names. A receive from anyone else, shown
 * or hidden, gets no link: its page would hand over the very address
 * poisoning wants copied.
 */
export function mayLinkExplorer(entry: ActivityEntry, counterparty: CounterpartyLabel): boolean {
  if (entry.kind !== 'receive') return true;
  return counterparty.kind === 'contact';
}

/**
 * The AI's leftover fee money, sent home by this phone's own key: money back
 * from the allowance, not from a stranger. Only a receive can be that, and
 * only by the exact signature this phone kept when it sent it.
 */
function asFeesHome(entry: ActivityEntry, feesHome: readonly string[]): ActivityRow | null {
  if (entry.kind !== 'receive' || !feesHome.includes(entry.signature)) return null;
  return {
    entry: { ...entry, kind: 'between_wallets' },
    counterparty: { kind: 'ai_fees' },
    link: explorerUrl(entry.signature),
  };
}

/**
 * Splits the entries into those listed and the small incoming transfers
 * hidden by default (dust.ts): a receive below the thresholds whose sender
 * is not exactly a contact of the verified book. A sender that merely looks
 * like a contact, or none at all, is hidden too. Without a verified book
 * (`null`) no sender is known, so every small receive is hidden. What the
 * AI had left for fees is the user's own, however little. Order is kept in
 * both lists.
 */
export function activityRows(
  entries: readonly ActivityEntry[],
  book: readonly KnownContact[] | null,
  feesHome: readonly string[] = [],
): ActivityRows {
  const shown: ActivityRow[] = [];
  const hidden: ActivityRow[] = [];
  for (const entry of entries) {
    const own = asFeesHome(entry, feesHome);
    if (own !== null) {
      shown.push(own);
      continue;
    }
    const counterparty = counterpartyLabel(entry.counterparty, book);
    const link = mayLinkExplorer(entry, counterparty) ? explorerUrl(entry.signature) : null;
    const row = { entry, counterparty, link };
    if (isSmallIncoming(entry) && counterparty.kind !== 'contact') hidden.push(row);
    else shown.push(row);
  }
  return { shown, hidden };
}
