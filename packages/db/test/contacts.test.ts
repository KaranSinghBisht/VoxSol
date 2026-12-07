import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contactNameKey } from '../src/contacts/contact-key.ts';
import {
  addContact,
  findContactByName,
  getContact,
  listContacts,
  removeContact,
} from '../src/contacts/contacts.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { contactInput, expectDbError, minutesAfter, newUser, T0 } from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

describe('contactNameKey', () => {
  it("compares names in @voxsol/intents' normal form, ignoring case and repeated spaces", () => {
    expect(contactNameKey('Mom')).toBe(contactNameKey('mom'));
    expect(contactNameKey('Ravi  Kumar')).toBe(contactNameKey('ravi kumar'));
    expect(contactNameKey('Ｍｏｍ')).toBe(contactNameKey('Mom'));
    expect(contactNameKey('मम्मी')).toBe('मम्मी');
    expect(contactNameKey('Mom')).not.toBe(contactNameKey('Mum'));
  });
});

describe('addContact', () => {
  it('saves the name, address, exact signed message, signature and signing time', async () => {
    const user = await newUser(database.app);
    const input = contactInput('मम्मी', 'mummy');
    const saved = await addContact(database.app, user.id, input, minutesAfter(T0, 1));
    expect(saved).toEqual({
      id: expect.any(String) as unknown,
      name: 'मम्मी',
      address: input.address,
      signedMessage: input.signedMessage,
      signature: input.signature,
      signedAt: T0,
      createdAt: minutesAfter(T0, 1),
    });
  });

  it('refuses a second live contact with the same name in compared form', async () => {
    const user = await newUser(database.app);
    await addContact(database.app, user.id, contactInput('Mom', 'first'), T0);
    await expectDbError(
      addContact(database.app, user.id, contactInput('mom', 'second'), T0),
      'contact_name_taken',
    );
    await expectDbError(
      addContact(database.app, user.id, contactInput('MOM', 'third'), T0),
      'contact_name_taken',
    );
  });

  it('lets two users each have a "Mom"', async () => {
    const [a, b] = [await newUser(database.app), await newUser(database.app)];
    await addContact(database.app, a.id, contactInput('Mom', 'a'), T0);
    await expect(
      addContact(database.app, b.id, contactInput('Mom', 'b'), T0),
    ).resolves.toBeDefined();
  });

  it("refuses a name @voxsol/intents refuses, a bad address or signature, and a message that doesn't bind both", async () => {
    const user = await newUser(database.app);
    const good = contactInput('Papa');
    const bad = [
      { ...contactInput('7xKX...gAsU'), name: '7xKX...gAsU' },
      { ...good, name: '9876543210' },
      { ...good, address: 'not an address' },
      { ...good, signature: good.signature.slice(0, 40) },
      { ...good, signedMessage: 'I approve.' },
      { ...good, signedMessage: `Address: ${good.address}` },
      { ...good, signedMessage: `${good.signedMessage}\u0000` },
    ];
    for (const contact of bad)
      await expectDbError(addContact(database.app, user.id, contact, T0), 'invalid_input');
  });
});

describe('finding, listing and removing contacts', () => {
  it('finds a contact by any spelling of its name, and lists live contacts by name', async () => {
    const user = await newUser(database.app);
    const mom = await addContact(database.app, user.id, contactInput('Mom', `${user.id}m`), T0);
    await addContact(database.app, user.id, contactInput('Bhaiya', `${user.id}b`), T0);
    expect((await findContactByName(database.app, user.id, '  MOM '))?.id).toBe(mom.id);
    expect(await findContactByName(database.app, user.id, 'Dad')).toBeNull();
    expect((await listContacts(database.app, user.id)).map((contact) => contact.name)).toEqual([
      'Bhaiya',
      'Mom',
    ]);
    expect((await getContact(database.app, user.id, mom.id))?.address).toBe(mom.address);
  });

  it('keeps a removed contact as a row, hides it, and frees its name', async () => {
    const user = await newUser(database.app);
    const mom = await addContact(database.app, user.id, contactInput('Mom', `${user.id}old`), T0);
    await removeContact(database.app, user.id, mom.id, minutesAfter(T0, 1));
    expect(await listContacts(database.app, user.id)).toEqual([]);
    expect(await getContact(database.app, user.id, mom.id)).toBeNull();
    expect(await findContactByName(database.app, user.id, 'Mom')).toBeNull();
    const kept = await database.asOwner(
      (sql) => sql`select removed_at from voxsol.contacts where id = ${mom.id}`,
    );
    expect(kept[0]?.removed_at).toEqual(minutesAfter(T0, 1));
    await expectDbError(
      removeContact(database.app, user.id, mom.id, minutesAfter(T0, 2)),
      'contact_not_found',
    );
    const renewed = await addContact(
      database.app,
      user.id,
      contactInput('Mom', `${user.id}new`),
      minutesAfter(T0, 3),
    );
    expect(renewed.id).not.toBe(mom.id);
  });
});
