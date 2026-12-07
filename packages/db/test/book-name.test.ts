import { isBookName as frozenRule } from '@voxsol/solana/message';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isBookName } from '../src/contacts/book-name.ts';
import { verifiedContactChange } from '../src/contacts/contact-change.ts';
import { applyContactChange, getAddressBook } from '../src/contacts/contacts.ts';
import { toDbError } from '../src/errors.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { changeFields, newUser, nextChange } from './support/fixtures.ts';

/** Names on both sides of every edge of the frozen rule. */
const CORPUS = [
  '',
  'Mom',
  ' Mom',
  'Mom ',
  'Ravi Kumar',
  'Ravi\tKumar',
  'Ravi\nKumar',
  'Ravi\u0085Kumar',
  'Ravi\u007fKumar',
  'Ravi Kumar',
  'Ravi Kumar',
  'Ravi�Kumar',
  'Ravi​Kumar',
  'Mum\ud800',
  'Mum\udbff',
  '\udc00Mum',
  'Mum \u{1F600}',
  'मम्मी',
  'R'.repeat(128),
  'R'.repeat(129),
  'Ravi 98765 43210',
];

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

describe('the frozen book-name rule', () => {
  it('agrees with @voxsol/solana/message on every edge', () => {
    for (const name of CORPUS) expect([name, isBookName(name)]).toEqual([name, frozenRule(name)]);
  });

  it("checks an add by today's name rule, and a remove by the frozen one only", async () => {
    const user = await newUser(database.app);
    const old = 'Ravi 98765 43210';
    const fields = changeFields(user, 1, 'add', 'Mom');
    expect(() => verifiedContactChange({ ...fields, name: old })).toThrow('invalid_input');
    const removal = verifiedContactChange({ ...fields, action: 'remove', name: old });
    expect(removal.name).toBe(old);
    expect(() => verifiedContactChange({ ...fields, action: 'remove', name: 'Mom\n' })).toThrow(
      'invalid_input',
    );
  });

  it('removes a contact saved under an older, looser name rule', async () => {
    const user = await newUser(database.app);
    const old = 'Ravi 98765 43210';
    const fields = changeFields(user, await nextChange(database.app, user), 'add', old);
    // As the owner: today's add rule refuses this name, an older one didn't.
    await database.asOwner(
      (sql) => sql`
        insert into voxsol.contact_changes (
          user_id, change_number, action, name, address, book_hash, signer, signature, signed_at
        ) values (
          ${user.id}, ${fields.changeNumber}, 'add', ${old}, ${fields.address}, ${fields.bookHash},
          ${fields.signer}, ${fields.signature}, ${fields.signedAt}
        )
      `,
    );
    const removal = changeFields(user, 2, 'remove', old);
    const stored = await applyContactChange(
      database.app,
      user.id,
      verifiedContactChange({ ...removal, address: fields.address }),
    ).then(
      (book) => book,
      (error: unknown) => toDbError(error).code,
    );
    expect(stored).not.toBe('invalid_input');
    expect((await getAddressBook(database.app, user.id)).contacts).toEqual([]);
  });
});
