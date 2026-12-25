import type { Address } from '@solana/kit';
import type { AddressBook } from '@voxsol/db';
import { addressBookHash, bookAfterChange, type BookContact } from '@voxsol/solana/message';
import { describe, expect, it } from 'vitest';
import { addressOf } from '@/server/test/support/test-wallet';
import { MAX_CONTACTS, type BookChangeRequest } from '../../contract';
import { changeProblem } from '../change-checks';

/**
 * The route's own checks, on their own. The database refuses most of the
 * same changes again under its lock, so through the route a check that
 * stopped working here would not be seen (change-handler.test.ts).
 */

const WALLET = addressOf(1);
const MOM = { name: 'Mom', address: addressOf(21) };
const RAVI = { name: 'Ravi Kumar', address: addressOf(22) };
/** The number of the last change already in the book. */
const LATEST = 7;

function bookOf(contacts: readonly BookContact[]): AddressBook {
  const createdAt = new Date('2026-12-01T00:00:00.000Z');
  return {
    contacts: contacts.map((each, index) => ({ id: String(index), createdAt, ...each })),
    latest: { changeNumber: LATEST } as AddressBook['latest'],
  };
}

/** The book's hash, or one no book has. */
async function hashOf(contacts: readonly BookContact[] | null): Promise<string> {
  const hash = contacts === null ? null : await addressBookHash(contacts);
  return hash ?? 'a'.repeat(64);
}

interface Edit {
  readonly action: 'add' | 'remove';
  readonly name: string;
  readonly address: Address;
}

/** What `edit` runs into on a book holding `contacts`, signed over the right book unless told otherwise. */
async function problem(
  contacts: readonly BookContact[],
  edit: Edit,
  signed: Partial<BookChangeRequest> = {},
) {
  const change: BookChangeRequest = {
    ...edit,
    change: LATEST + 1,
    bookAfter: await hashOf(bookAfterChange(contacts, edit)),
    wallet: WALLET,
    signedAt: '2026-12-25T00:00:00.000Z',
    signature: 'not read here' as BookChangeRequest['signature'],
    ...signed,
  };
  return changeProblem(bookOf(contacts), change, WALLET);
}

const add = (contact: Omit<Edit, 'action'>): Edit => ({ action: 'add', ...contact });
const remove = (contact: Omit<Edit, 'action'>): Edit => ({ action: 'remove', ...contact });

describe('changeProblem', () => {
  it('lets through an add and a remove signed over the book they make', async () => {
    expect(await problem([MOM], add(RAVI))).toBeNull();
    expect(await problem([MOM, RAVI], remove(RAVI))).toBeNull();
  });

  it('takes only the next number', async () => {
    for (const change of [LATEST, LATEST + 2]) {
      expect(await problem([MOM], add(RAVI), { change })).toBe('change_conflict');
    }
  });

  it('refuses a second contact under a name that reads the same', async () => {
    expect(await problem([MOM], add({ name: 'mom', address: RAVI.address }))).toBe('name_taken');
  });

  it('refuses the wallet itself, a name with a line break, and one contact too many', async () => {
    expect(await problem([], add({ name: 'Me', address: WALLET }))).toBe('address_is_wallet');
    expect(await problem([], add({ ...MOM, name: 'Mom\nDad' }))).toBe('invalid_name');
    const full = Array.from({ length: MAX_CONTACTS }, (_, index) => ({
      name: `Friend ${String.fromCharCode(65 + (index % 26))}${String(index)}`,
      address: addressOf(100 + index),
    }));
    expect(await problem(full.slice(1), add(MOM))).toBeNull();
    expect(await problem(full, add(MOM))).toBe('limit_reached');
  });

  it('removes only a contact with exactly that name and that address', async () => {
    const swapped = { name: MOM.name, address: RAVI.address };
    expect(await problem([MOM, RAVI], remove(swapped))).toBe('contact_not_found');
    expect(await problem([MOM], remove(RAVI))).toBe('contact_not_found');
  });

  it('refuses a signature over any other book than the one the change makes', async () => {
    const other = await hashOf([MOM]);
    expect(await problem([MOM], add(RAVI), { bookAfter: other })).toBe('book_mismatch');
    expect(await problem([MOM, RAVI], remove(MOM), { bookAfter: other })).toBe('book_mismatch');
  });
});
