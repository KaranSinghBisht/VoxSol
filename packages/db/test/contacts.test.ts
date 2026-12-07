import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contactNameKey } from '../src/contacts/contact-key.ts';
import {
  addContact,
  findContactByName,
  getContact,
  listContacts,
  removeContact,
  verifiedContact,
} from '../src/contacts/contacts.ts';
import { DbError, toDbError } from '../src/errors.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { address, contactFields, expectDbError, newUser, signature } from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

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

describe('verifiedContact', () => {
  it('brands the fields after checking their shapes, never the signature', () => {
    expect(() => verifiedContact({ ...contactFieldsFor('x'), address: 'nope' })).toThrow(DbError);
    expect(() => verifiedContact({ ...contactFieldsFor('x'), name: '7xKX...gAsU' })).toThrow(
      DbError,
    );
    expect(() =>
      verifiedContact({ ...contactFieldsFor('x'), signedMessage: new Uint8Array(1025) }),
    ).toThrow(DbError);
    expect(() =>
      verifiedContact({ ...contactFieldsFor('x'), signature: signature('x').slice(0, 40) }),
    ).toThrow(DbError);
  });
});

/** Fields shaped right but signed by nobody in particular, for shape checks only. */
function contactFieldsFor(name: string) {
  return {
    name,
    address: address(`to:${name}`),
    signer: address(`signer:${name}`),
    signedMessage: new TextEncoder().encode(name),
    signature: signature(name),
  };
}

describe('addContact', () => {
  it('saves the name, address, signer, exact signed bytes and signature', async () => {
    const user = await newUser(database.app);
    const fields = contactFields(user, 'मम्मी', 'mummy');
    const saved = await addContact(database.app, user.id, verifiedContact(fields));
    expect(saved).toMatchObject({
      name: 'मम्मी',
      address: fields.address,
      signer: user.walletAddress,
      signature: fields.signature,
    });
    expect(Array.from(saved.signedMessage)).toEqual(Array.from(fields.signedMessage));
  });

  it("refuses a signer other than the user's own verified wallet", async () => {
    const [user, other] = [await newUser(database.app), await newUser(database.app)];
    const theirs = verifiedContact(contactFields(other, 'Mom'));
    await expectDbError(addContact(database.app, user.id, theirs), 'wallet_mismatch');
    const stranger = verifiedContact({ ...contactFields(user, 'Dad'), signer: address('x') });
    await expectDbError(addContact(database.app, user.id, stranger), 'wallet_mismatch');
  });

  it('refuses a second live contact whose name matches in compared form', async () => {
    const user = await newUser(database.app);
    await addContact(database.app, user.id, verifiedContact(contactFields(user, 'Straße', 'a')));
    const clash = verifiedContact(contactFields(user, 'STRASSE', 'b'));
    await expectDbError(addContact(database.app, user.id, clash), 'contact_name_taken');
  });

  it('lets two users each have a "Mom"', async () => {
    const [a, b] = [await newUser(database.app), await newUser(database.app)];
    await addContact(database.app, a.id, verifiedContact(contactFields(a, 'Mom')));
    const theirs = addContact(database.app, b.id, verifiedContact(contactFields(b, 'Mom')));
    await expect(theirs).resolves.toBeDefined();
  });
});

describe('finding, listing and removing contacts', () => {
  it('finds a contact by any spelling of its name, and lists live contacts by name', async () => {
    const user = await newUser(database.app);
    const mom = await addContact(
      database.app,
      user.id,
      verifiedContact(contactFields(user, 'Mom')),
    );
    await addContact(database.app, user.id, verifiedContact(contactFields(user, 'Bhaiya')));
    expect((await findContactByName(database.app, user.id, '  MOM '))?.id).toBe(mom.id);
    expect(await findContactByName(database.app, user.id, 'Dad')).toBeNull();
    const names = (await listContacts(database.app, user.id)).map((contact) => contact.name);
    expect(names).toEqual(['Bhaiya', 'Mom']);
    expect((await getContact(database.app, user.id, mom.id))?.address).toBe(mom.address);
  });

  it('keeps a removed contact as a row, hides it, and frees its name', async () => {
    const user = await newUser(database.app);
    const old = verifiedContact(contactFields(user, 'Mom', `${user.id}old`));
    const mom = await addContact(database.app, user.id, old);
    await removeContact(database.app, user.id, mom.id);
    expect(await listContacts(database.app, user.id)).toEqual([]);
    expect(await getContact(database.app, user.id, mom.id)).toBeNull();
    expect(await findContactByName(database.app, user.id, 'Mom')).toBeNull();
    await expectDbError(removeContact(database.app, user.id, mom.id), 'contact_not_found');
    const fresh = verifiedContact(contactFields(user, 'Mom', `${user.id}new`));
    expect((await addContact(database.app, user.id, fresh)).id).not.toBe(mom.id);
  });

  it('never brings a removed contact back, whoever tries', async () => {
    const user = await newUser(database.app);
    const mom = await addContact(
      database.app,
      user.id,
      verifiedContact(contactFields(user, 'Mom')),
    );
    await removeContact(database.app, user.id, mom.id);
    const revive = (): Promise<unknown> =>
      database.app`update voxsol.contacts set removed_at = null where id = ${mom.id}`;
    expect(
      await revive().then(
        () => 'succeeded',
        (error: unknown) => toDbError(error).code,
      ),
    ).toBe('immutable');
  });
});
