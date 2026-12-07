import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifiedContactChange } from '../src/contacts/contact-change.ts';
import { contactNameKey } from '../src/contacts/contact-key.ts';
import {
  applyContactChange,
  findContactByName,
  getAddressBook,
  getContact,
  listContactChanges,
} from '../src/contacts/contacts.ts';
import { DbError, toDbError } from '../src/errors.ts';
import type { User } from '../src/users/user-row.ts';
import { dbNow, expectBetween } from './support/ageing.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import {
  address,
  changeFields,
  expectDbError,
  newContact,
  newUser,
  nextChange,
  signature,
} from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

async function apply(
  user: User,
  number: number,
  action: 'add' | 'remove',
  name: string,
  label?: string,
) {
  const change = verifiedContactChange(changeFields(user, number, action, name, label));
  return applyContactChange(database.app, user.id, change);
}

async function outcome(run: () => Promise<unknown>): Promise<string> {
  return run().then(
    () => 'succeeded',
    (error: unknown) => toDbError(error).code,
  );
}

describe('contactNameKey', () => {
  it("compares names in @voxsol/intents' normal form, folding case and repeated spaces", () => {
    expect(contactNameKey('Mom')).toBe(contactNameKey('mom'));
    expect(contactNameKey('Ravi  Kumar')).toBe(contactNameKey('ravi kumar'));
    expect(contactNameKey('Ｍｏｍ')).toBe(contactNameKey('Mom'));
    expect(contactNameKey('मम्मी')).toBe('मम्मी');
    expect(contactNameKey('Mom')).not.toBe(contactNameKey('Mum'));
  });

  it('folds case beyond lower-casing: ß as ss, and both Greek sigmas', () => {
    expect(contactNameKey('Straße')).toBe(contactNameKey('STRASSE'));
    expect(contactNameKey('ΟΔΟΣ')).toBe(contactNameKey('οδοσ'));
    expect(contactNameKey('ΟΔΟΣ')).toBe(contactNameKey('οδος'));
  });
});

describe('verifiedContactChange', () => {
  it('brands the fields after checking their shapes, never the signature', async () => {
    const user = await newUser(database.app);
    const good = changeFields(user, 1, 'add', 'Mom');
    const bad = [
      { ...good, changeNumber: 0 },
      { ...good, changeNumber: 1.5 },
      { ...good, name: '7xKX...gAsU' },
      { ...good, address: 'nope' },
      { ...good, bookHash: 'A'.repeat(64) },
      { ...good, signature: signature('x').slice(0, 40) },
      { ...good, action: 'rename' },
    ];
    for (const fields of bad) expect(() => verifiedContactChange(fields as never)).toThrow(DbError);
  });
});

describe('applyContactChange', () => {
  it('adds a contact and returns the book with the change that signed it', async () => {
    const user = await newUser(database.app);
    const before = await dbNow(database);
    const book = await apply(user, 1, 'add', 'मम्मी', 'mummy');
    const fields = changeFields(user, 1, 'add', 'मम्मी', 'mummy');
    expect(book.contacts.map((c) => [c.name, c.address])).toEqual([['मम्मी', fields.address]]);
    expect(book.latest).toMatchObject({
      changeNumber: 1,
      action: 'add',
      bookHash: fields.bookHash,
      signer: user.walletAddress,
      signature: fields.signature,
      signedAt: fields.signedAt,
    });
    expectBetween(book.latest?.receivedAt ?? null, before, await dbNow(database));
    expect(await getAddressBook(database.app, user.id)).toEqual(book);
  });

  it('takes only the next change number, so a second device reloads and signs again', async () => {
    const user = await newUser(database.app);
    await expectDbError(apply(user, 2, 'add', 'Mom'), 'contact_change_out_of_order');
    await apply(user, 1, 'add', 'Mom');
    await expectDbError(apply(user, 1, 'add', 'Dad'), 'contact_change_out_of_order');
    await expectDbError(apply(user, 3, 'add', 'Dad'), 'contact_change_out_of_order');
    expect((await apply(user, 2, 'add', 'Dad')).latest?.changeNumber).toBe(2);
  });

  it("refuses a signer other than the user's own verified wallet, and stores nothing", async () => {
    const [user, other] = [await newUser(database.app), await newUser(database.app)];
    const theirs = verifiedContactChange({
      ...changeFields(user, 1, 'add', 'Mom'),
      signer: other.walletAddress ?? '',
    });
    await expectDbError(applyContactChange(database.app, user.id, theirs), 'wallet_mismatch');
    expect(await getAddressBook(database.app, user.id)).toEqual({ contacts: [], latest: null });
  });

  it('refuses a name already in use in compared form, and stores nothing', async () => {
    const user = await newUser(database.app);
    await apply(user, 1, 'add', 'Straße', 'first');
    await expectDbError(apply(user, 2, 'add', 'STRASSE', 'second'), 'contact_name_taken');
    expect((await getAddressBook(database.app, user.id)).latest?.changeNumber).toBe(1);
  });

  it('removes a live contact by name and address, and refuses one that is not there', async () => {
    const user = await newUser(database.app);
    const mom = await newContact(database.app, user, 'Mom');
    await expectDbError(apply(user, 2, 'remove', 'Mom', 'someone else'), 'contact_not_found');
    await expectDbError(apply(user, 2, 'remove', 'Dad'), 'contact_not_found');
    const book = await apply(user, 2, 'remove', 'MOM', `${user.id}:Mom`);
    expect(book.contacts).toEqual([]);
    expect(book.latest).toMatchObject({ changeNumber: 2, action: 'remove' });
    expect(await getContact(database.app, user.id, mom.id)).toBeNull();
    await expectDbError(apply(user, 3, 'remove', 'Mom'), 'contact_not_found');
  });

  it('makes a new row when a removed name is added again; the old one stays removed', async () => {
    const user = await newUser(database.app);
    const first = await newContact(database.app, user, 'Mom');
    await apply(user, 2, 'remove', 'Mom');
    const again = await apply(user, 3, 'add', 'Mom');
    expect(again.contacts.map((c) => c.id)).not.toContain(first.id);
    expect(again.contacts).toHaveLength(1);
    const revive = (): Promise<unknown> =>
      database.asOwner(
        (sql) => sql`update voxsol.contacts set removed_by = null where id = ${first.id}`,
      );
    expect(await outcome(revive)).toBe('immutable');
  });
});

describe('only signed changes touch the book', () => {
  it('gives the app no way to write contacts directly', async () => {
    const user = await newUser(database.app);
    const mom = await newContact(database.app, user, 'Mom');
    const writes = [
      () => database.app`update voxsol.contacts set address = ${address('x')} where id = ${mom.id}`,
      () => database.app`update voxsol.contacts set removed_by = null where id = ${mom.id}`,
      () => database.app`delete from voxsol.contacts where id = ${mom.id}`,
      () => database.app`
        insert into voxsol.contacts (user_id, name, address, added_by)
        values (${user.id}, 'X', ${address('x')}, gen_random_uuid())
      `,
    ];
    for (const write of writes) expect(await outcome(write)).toBe('permission_denied');
  });

  it('keeps every change as signed: no update or delete, even by the owner', async () => {
    const user = await newUser(database.app);
    await newContact(database.app, user, 'Mom');
    const appUpdate = (): Promise<unknown> =>
      database.app`update voxsol.contact_changes set address = ${address('x')} where user_id = ${user.id}`;
    expect(await outcome(appUpdate)).toBe('permission_denied');
    const ownerDelete = (): Promise<unknown> =>
      database.asOwner((sql) => sql`delete from voxsol.contact_changes where user_id = ${user.id}`);
    expect(await outcome(ownerDelete)).toBe('immutable');
  });

  it('stores a signature once, so an old signed change cannot come back under a new number', async () => {
    const user = await newUser(database.app);
    await apply(user, 1, 'add', 'Mom');
    const replay = {
      ...changeFields(user, 2, 'add', 'Dad'),
      signature: changeFields(user, 1, 'add', 'Mom').signature,
    };
    const call = applyContactChange(database.app, user.id, verifiedContactChange(replay));
    await expectDbError(call, 'contact_change_replayed');
  });
});

describe('the name key the database enforces', () => {
  it('is computed by the database (NFKC, trimmed, spaces collapsed, case folded), never sent by the app', async () => {
    const keys = await database.app<{ a: string; b: string }[]>`
      select voxsol.contact_name_key(' Ｍｏｍ ') as a, voxsol.contact_name_key('Ravi   KUMAR') as b
    `;
    expect([keys[0]?.a, keys[0]?.b]).toEqual(['mom', 'ravi kumar']);
    const user = await newUser(database.app);
    const sent = (): Promise<unknown> => database.app`
      insert into voxsol.contact_changes (user_id, change_number, action, name, name_key, address,
        book_hash, signer, signature, signed_at)
      values (${user.id}, 1, 'add', 'Mom', 'something else', ${address('x')}, ${'a'.repeat(64)},
        ${user.walletAddress ?? ''}, ${signature('raw')}, now())
    `;
    expect(await outcome(sent)).toBe('invalid_input');
  });

  it('keeps two live contacts from sharing a name even when the app skips its own check', async () => {
    const user = await newUser(database.app);
    await apply(user, 1, 'add', 'Mom');
    const direct = (): Promise<unknown> => database.app`
      insert into voxsol.contact_changes (user_id, change_number, action, name, address,
        book_hash, signer, signature, signed_at)
      values (${user.id}, 2, 'add', 'MOM', ${address('other')}, ${'b'.repeat(64)},
        ${user.walletAddress ?? ''}, ${signature('direct')}, now())
    `;
    expect(await outcome(direct)).toBe('contact_name_taken');
  });
});

describe('reading the book', () => {
  it('finds a live contact by any spelling of its name or by ID, and lists the book by name', async () => {
    const user = await newUser(database.app);
    const mom = await newContact(database.app, user, 'Mom');
    await newContact(database.app, user, 'Bhaiya');
    expect((await findContactByName(database.app, user.id, '  MOM '))?.id).toBe(mom.id);
    expect(await findContactByName(database.app, user.id, 'Dad')).toBeNull();
    expect((await getContact(database.app, user.id, mom.id))?.address).toBe(mom.address);
    const names = (await getAddressBook(database.app, user.id)).contacts.map((c) => c.name);
    expect(names).toEqual(['Bhaiya', 'Mom']);
  });

  it('pages the full history of signed changes, oldest first', async () => {
    const user = await newUser(database.app);
    for (const name of ['A', 'B', 'C']) await newContact(database.app, user, name);
    await apply(user, await nextChange(database.app, user), 'remove', 'B');
    const first = await listContactChanges(database.app, user.id, { limit: 3 });
    expect(first.map((c) => [c.changeNumber, c.action, c.name])).toEqual([
      [1, 'add', 'A'],
      [2, 'add', 'B'],
      [3, 'add', 'C'],
    ]);
    const rest = await listContactChanges(database.app, user.id, { limit: 3, after: 3 });
    expect(rest.map((c) => [c.changeNumber, c.action, c.name])).toEqual([[4, 'remove', 'B']]);
    await expectDbError(listContactChanges(database.app, user.id, { limit: 0 }), 'invalid_input');
  });
});
