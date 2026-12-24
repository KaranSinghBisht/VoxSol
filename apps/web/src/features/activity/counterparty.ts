/** A contact of the user's own verified address book (features/contacts/verify-book.ts). */
export interface KnownContact {
  readonly name: string;
  readonly address: string;
}

/**
 * Who is on the other side, as Activity may show it:
 * - contact: an address exactly in the verified book, shown by its name;
 * - unknown: any other address, shown masked and marked as not a contact.
 *   `lookalikeOf` names a contact whose address starts or ends with the
 *   same three characters, case aside: the shape address poisoning imitates;
 * - ai_fees: this phone's own AI key, sending home what it had left for fees
 *   (features/allowance/fees-home.ts): known by the transaction, not the address;
 * - none: no other side (a swap) or none the transaction shows.
 * The full address is never shown, so it can't be copied from here.
 */
export type CounterpartyLabel =
  | { readonly kind: 'contact'; readonly name: string }
  | { readonly kind: 'unknown'; readonly masked: string; readonly lookalikeOf: string | null }
  | { readonly kind: 'ai_fees' }
  | { readonly kind: 'none' };

/** How many characters a masked address keeps at each end. */
const MASK_ENDS = 4;

/** "7xKX…AsU2": the ends only. Too short to copy from, and never offered for copying. */
export function maskAddress(address: string): string {
  if (address.length <= MASK_ENDS * 2) return '…';
  return `${address.slice(0, MASK_ENDS)}…${address.slice(-MASK_ENDS)}`;
}

/**
 * How many characters at either end make an address look like a contact's.
 * Poisoning grinds addresses to match a few characters at the start or the
 * end; three, in any case, is far cheaper to grind than four exactly.
 */
const LOOKALIKE_ENDS = 3;

/** Whether two different addresses share their first or their last three characters, case aside. */
function looksAlike(address: string, other: string): boolean {
  if (address === other) return false;
  const a = address.toLowerCase();
  const b = other.toLowerCase();
  const start = a.slice(0, LOOKALIKE_ENDS) === b.slice(0, LOOKALIKE_ENDS);
  return start || a.slice(-LOOKALIKE_ENDS) === b.slice(-LOOKALIKE_ENDS);
}

/** A contact whose address starts or ends like `address` but isn't it. */
function lookalikeOf(address: string, book: readonly KnownContact[]): string | null {
  return book.find((contact) => looksAlike(address, contact.address))?.name ?? null;
}

/**
 * The label for an address. Only an exact match in `book` gives a name:
 * the book is the one this browser verified against the session's wallet,
 * never a name the server sent. Without a verified book (`null`), every
 * address is unknown.
 */
export function counterpartyLabel(
  address: string | null,
  book: readonly KnownContact[] | null,
): CounterpartyLabel {
  if (address === null) return { kind: 'none' };
  const contacts = book ?? [];
  const contact = contacts.find((each) => each.address === address);
  if (contact !== undefined) return { kind: 'contact', name: contact.name };
  return {
    kind: 'unknown',
    masked: maskAddress(address),
    lookalikeOf: lookalikeOf(address, contacts),
  };
}
