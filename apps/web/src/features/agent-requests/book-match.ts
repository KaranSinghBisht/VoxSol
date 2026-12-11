/** A contact this browser may pay. Set aside means shown, never paid. */
export interface PayableEntry {
  readonly name: string;
  readonly address: string;
  readonly setAside: 'duplicate' | 'name_rule' | null;
}

export interface UsableBook {
  readonly status: 'usable';
  readonly entries: readonly PayableEntry[];
}

export interface UnusableBook {
  readonly status: 'unusable';
}

/** The address book as this browser holds it. Only a verified usable book can match. */
export type BookForMatch =
  | { readonly state: 'loading' | 'not_available' | 'failed' }
  | { readonly state: 'verified'; readonly book: UsableBook | UnusableBook };

export interface AskedContact {
  readonly contactName: string | null;
  readonly contactAddress: string | null;
}

export type BookMatch =
  | { readonly ok: true; readonly name: string; readonly address: string; readonly index: number }
  | { readonly ok: false; readonly reason: 'loading' | 'failed' | 'unusable' | 'missing' };

/**
 * A payment may be reviewed only when this browser's signed book has the
 * same name and the same address, and that contact can be paid. The index
 * is among payable contacts, so a set-aside row above it is not selected.
 */
export function matchContact(view: BookForMatch, asked: AskedContact): BookMatch {
  if (view.state !== 'verified') return { ok: false, reason: closed(view.state) };
  return matchBook(view.book, asked);
}

function closed(state: 'loading' | 'not_available' | 'failed'): 'loading' | 'failed' {
  return state === 'failed' ? 'failed' : 'loading';
}

function matchBook(book: UsableBook | UnusableBook, asked: AskedContact): BookMatch {
  if (book.status !== 'usable') return { ok: false, reason: 'unusable' };
  return matchPayable(book.entries, asked);
}

function matchPayable(entries: readonly PayableEntry[], asked: AskedContact): BookMatch {
  if (asked.contactName === null || asked.contactAddress === null)
    return { ok: false, reason: 'missing' };
  const payable = entries.filter((entry) => entry.setAside === null);
  const index = payable.findIndex(
    (entry) => entry.name === asked.contactName && entry.address === asked.contactAddress,
  );
  const found = index < 0 ? undefined : payable[index];
  if (found === undefined) return { ok: false, reason: 'missing' };
  return { ok: true, name: found.name, address: found.address, index };
}
