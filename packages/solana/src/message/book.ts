import { contactNameKey } from '@voxsol/intents/contact-name';
import { isBookName, isContactNameLine, isWalletAddress } from './fields';

/**
 * The address book's canonical form and its hash: what every address book
 * change signs (`bookAfter`), computed the same way by the browser and the
 * server.
 *
 * The canonical form is one line per contact, the contact's name, a tab
 * (U+0009) and its address, sorted by the UTF-8 bytes of each line, joined
 * with line feeds (U+000A), with no line feed at the end. An empty book is
 * the empty string. A name can hold neither a tab nor a line break, so the
 * form can't be read two ways. The sort is on the bytes, not on a name key,
 * so it never changes when the look-alike table does. The hash is SHA-256
 * of the form's UTF-8 bytes, as 64 lowercase hex digits.
 */

/** One contact as the canonical form holds it. */
export interface BookContact {
  readonly name: string;
  readonly address: string;
}

/** The hash of the empty book: SHA-256 of zero bytes. */
export const EMPTY_ADDRESS_BOOK_HASH =
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return a.length - b.length;
}

/**
 * The canonical form of `contacts`, or null if any contact isn't one a book
 * may hold (a name the signed message can't carry, see isBookName, or no
 * address) or two lines are the same.
 */
export function addressBookText(contacts: readonly BookContact[]): string | null {
  if (contacts.some((each) => !isBookName(each.name) || !isWalletAddress(each.address))) {
    return null;
  }
  const encoder = new TextEncoder();
  const lines = contacts.map((each) => `${each.name}\t${each.address}`);
  const sorted = lines
    .map((line) => ({ line, bytes: encoder.encode(line) }))
    .sort((a, b) => compareBytes(a.bytes, b.bytes))
    .map((each) => each.line);
  if (sorted.some((line, index) => index > 0 && line === sorted[index - 1])) return null;
  return sorted.join('\n');
}

/** SHA-256 of the canonical form, as 64 lowercase hex digits; null where addressBookText is. */
export async function addressBookHash(contacts: readonly BookContact[]): Promise<string | null> {
  const text = addressBookText(contacts);
  if (text === null) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The book after adding or removing one contact, or null when the change
 * can't apply: adding a name that fails today's contact-name rule or is
 * already in use (compared by contactNameKey from @voxsol/intents), or
 * removing a contact the book doesn't hold with exactly that name and
 * address.
 */
export function bookAfterChange(
  contacts: readonly BookContact[],
  change: { readonly action: 'add' | 'remove' } & BookContact,
): BookContact[] | null {
  if (change.action === 'add') {
    if (!isContactNameLine(change.name)) return null;
    const key = contactNameKey(change.name);
    if (contacts.some((each) => contactNameKey(each.name) === key)) return null;
    return [...contacts, { name: change.name, address: change.address }];
  }
  const index = contacts.findIndex(
    (each) => each.name === change.name && each.address === change.address,
  );
  if (index < 0) return null;
  return contacts.filter((_each, at) => at !== index);
}
