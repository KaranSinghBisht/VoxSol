import {
  applyContactChange,
  getAddressBook,
  verifiedContactChange,
  type AddressBook,
  type Db,
  type User,
} from '@voxsol/db';
import type { BookContact } from '@voxsol/solana/message';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { base58Of } from '@/features/signing/wire-fields';
import { read, testPrivy, type TestPrivy } from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { addressOf, type TestWallet } from '@/server/test/support/test-wallet';
import { MAX_CONTACTS } from '../../contract';
import { contactsUser, signedChange, type Edit } from './change-helpers';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

const MOM = { name: 'Mom', address: addressOf(21) };
const RAVI = { name: 'Ravi Kumar', address: addressOf(22) };
const add = (contact: Omit<Edit, 'action'>): Edit => ({ action: 'add', ...contact });

/**
 * Another device's change, stored straight through the database as the
 * route would store it, signed by the same wallet.
 */
async function otherDeviceAdds(db: Db, user: User, wallet: TestWallet, edit: Edit, change: number) {
  const signed = await signedChange(wallet, [], edit, change);
  await applyContactChange(
    db,
    user.id,
    verifiedContactChange({
      changeNumber: change,
      action: 'add',
      name: signed.name,
      address: signed.address,
      bookHash: signed.bookAfter,
      signer: signed.wallet,
      signature: signed.signature,
      signedAt: new Date(signed.signedAt),
    }),
  );
}

describe('two devices changing one book', () => {
  it('lets one of two changes with the same number land; the other gets change_conflict', async () => {
    const { send, wallet, user } = await contactsUser(database.app, privy);
    const [mom, ravi] = await Promise.all([
      signedChange(wallet, [], add(MOM), 1),
      signedChange(wallet, [], add(RAVI), 1),
    ]);
    const answers = await Promise.all([send(mom), send(ravi)]);
    const results = await Promise.all(answers.map(read));
    expect(results.map(([status]) => status).sort()).toEqual([201, 409]);
    expect(results.find(([status]) => status === 409)?.[1]).toEqual({ error: 'change_conflict' });
    const book = await getAddressBook(database.app, user.id);
    expect(book.contacts).toHaveLength(1);
    expect(book.latest?.changeNumber).toBe(1);
  });

  it("answers change_conflict when the hash matched the book read but another device's change landed first", async () => {
    let user: User | null = null;
    let wallet: TestWallet | null = null;
    const readBook = async (db: Db, userId: string): Promise<AddressBook> => {
      const book = await getAddressBook(db, userId);
      if (user !== null && wallet !== null) await otherDeviceAdds(db, user, wallet, add(RAVI), 1);
      return book;
    };
    const setup = await contactsUser(database.app, privy, { readBook });
    [user, wallet] = [setup.user, setup.wallet];
    const body = await signedChange(setup.wallet, [], add(MOM), 1);
    expect(await read(await setup.send(body))).toEqual([
      409,
      { error: 'change_conflict' },
      'no-store',
    ]);
    const book = await getAddressBook(database.app, setup.user.id);
    expect(book.contacts.map((each) => each.name)).toEqual(['Ravi Kumar']);
  });

  it('answers name_taken when the other device added the same name first', async () => {
    let user: User | null = null;
    let wallet: TestWallet | null = null;
    const sameName = { action: 'add' as const, name: 'MOM', address: addressOf(23) };
    const readBook = async (db: Db, userId: string): Promise<AddressBook> => {
      const book = await getAddressBook(db, userId);
      if (user !== null && wallet !== null) await otherDeviceAdds(db, user, wallet, sameName, 1);
      return book;
    };
    const setup = await contactsUser(database.app, privy, { readBook });
    [user, wallet] = [setup.user, setup.wallet];
    const body = await signedChange(setup.wallet, [], add(MOM), 1);
    expect(await read(await setup.send(body))).toEqual([409, { error: 'name_taken' }, 'no-store']);
  });
});

describe('the hash check inside the transaction', () => {
  it('refuses book_mismatch and stores nothing when the book read was stale but its number right', async () => {
    // The book read leaves Mom out while naming the right latest change: only the
    // check after applying, on the contacts the database now holds, can see it.
    let stale = false;
    const readBook = async (db: Db, userId: string): Promise<AddressBook> => {
      const book = await getAddressBook(db, userId);
      return stale ? { ...book, contacts: [] } : book;
    };
    const { send, wallet, user, log } = await contactsUser(database.app, privy, { readBook });
    expect((await send(await signedChange(wallet, [], add(MOM), 1))).status).toBe(201);
    stale = true;
    // Signed over the stale book: Ravi alone, as change 2.
    const body = await signedChange(wallet, [], add(RAVI), 2);
    expect(await read(await send(body))).toEqual([409, { error: 'book_mismatch' }, 'no-store']);
    const book = await getAddressBook(database.app, user.id);
    expect([book.latest?.changeNumber, book.contacts.map((each) => each.name)]).toEqual([
      1,
      ['Mom'],
    ]);
    expect(log).toHaveBeenCalledWith('contacts.stored_book_mismatch', { change: 2, action: 'add' });
  });
});

describe('the contact limit', () => {
  it(`refuses an add past ${String(MAX_CONTACTS)} contacts: limit_reached`, async () => {
    const { send, wallet, user } = await contactsUser(database.app, privy);
    const contacts: BookContact[] = [];
    for (let index = 0; index < MAX_CONTACTS; index += 1) {
      const contact = { name: `Friend ${String(index)}`, address: addressOf(100 + index) };
      contacts.push(contact);
      await applyContactChange(
        database.app,
        user.id,
        verifiedContactChange({
          changeNumber: index + 1,
          action: 'add',
          ...contact,
          bookHash: 'c'.repeat(64),
          signer: wallet.address,
          signature: base58Of(new Uint8Array(64).fill(index + 1)),
          signedAt: new Date(),
        }),
      );
    }
    const one = { action: 'add' as const, name: 'One more', address: addressOf(250) };
    const body = await signedChange(wallet, contacts, one, MAX_CONTACTS + 1);
    expect(await read(await send(body))).toEqual([409, { error: 'limit_reached' }, 'no-store']);
  });
});
