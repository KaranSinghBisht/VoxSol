import 'server-only';
import type { AddressBook } from '@voxsol/db';
import { contactNameKey } from '@voxsol/intents/contact-name';
import {
  addressBookHash,
  bookAfterChange,
  isContactNameLine,
  type BookContact,
} from '@voxsol/solana/message';
import { MAX_CONTACTS, type BookChangeRequest, type ContactError } from '../contract';

/** The book's contacts as its canonical form holds them: name and address. */
export function bookContactsOf(book: AddressBook): BookContact[] {
  return book.contacts.map(({ name, address }) => ({ name, address }));
}

/** Why an add can't apply to these contacts, by the rules a person can act on, or null. */
function addProblem(
  contacts: readonly BookContact[],
  change: BookChangeRequest,
  wallet: string,
): ContactError | null {
  // Today's whole rule: @voxsol/intents' contactNameProblem, no line break, at most 64.
  if (!isContactNameLine(change.name)) return 'invalid_name';
  const key = contactNameKey(change.name);
  if (contacts.some((each) => contactNameKey(each.name) === key)) return 'name_taken';
  if (change.address === wallet) return 'address_is_wallet';
  if (contacts.length >= MAX_CONTACTS) return 'limit_reached';
  return null;
}

/**
 * Why `change` can't be the next change of `book` as the database holds it
 * now, or null. In order: its number must be the stored latest plus 1
 * (change_conflict: another device changed the book; reload); an add must
 * pass the name rule, use a name no contact has by contactNameKey (the
 * application's key, stricter than the database's), not be the user's own
 * wallet and stay within MAX_CONTACTS; a remove must name a contact by
 * exactly its name and address; and the signed `bookAfter` must be the hash
 * of the book with the change applied (bookAfterChange, addressBookHash),
 * or book_mismatch.
 */
export async function changeProblem(
  book: AddressBook,
  change: BookChangeRequest,
  wallet: string,
): Promise<ContactError | null> {
  if (change.change !== (book.latest?.changeNumber ?? 0) + 1) return 'change_conflict';
  const contacts = bookContactsOf(book);
  if (change.action === 'add') {
    const problem = addProblem(contacts, change, wallet);
    if (problem !== null) return problem;
  } else if (!contacts.some((c) => c.name === change.name && c.address === change.address)) {
    return 'contact_not_found';
  }
  const after = bookAfterChange(contacts, change);
  if (after === null) return change.action === 'add' ? 'name_taken' : 'contact_not_found';
  return (await addressBookHash(after)) === change.bookAfter ? null : 'book_mismatch';
}
