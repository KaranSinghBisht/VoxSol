import { describe, expect, it, vi } from 'vitest';
import { ok, unavailable } from '@/features/auth/api-outcome';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { CONTACT_SAVE_PROBLEMS } from '../add-contact-flow';
import { contactSaveProblemOf, listContacts, removeContact, saveContact } from '../contacts-api';
import { CONTACT_ERRORS, type ContactError } from '../contract';
import { ADDRESS_PROBLEMS, NAME_PROBLEMS } from '../new-contact';

function deps(response: Response) {
  const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(response));
  return { getToken: () => Promise.resolve('token-1'), fetch: fetchImpl };
}

const signal = () => new AbortController().signal;
const notFound = () => Response.json({ error: 'not_found' }, { status: 404 });

describe('listContacts', () => {
  it('reads the list', async () => {
    const answer = await listContacts(signal(), deps(Response.json({ contacts: [] })));
    expect(answer).toEqual(ok({ kind: 'list', contacts: [] }));
  });

  it.each([
    ['a 404 from a route that does not exist yet', notFound()],
    [
      'a 503 from a route without its database',
      Response.json({ error: 'unavailable' }, { status: 503 }),
    ],
  ])('says contacts are not available yet on %s', async (_case, response) => {
    expect(await listContacts(signal(), deps(response))).toEqual(ok({ kind: 'not_available' }));
  });

  it('is unavailable for a 500, or a body it can’t read', async () => {
    expect(await listContacts(signal(), deps(Response.json({}, { status: 500 })))).toEqual(
      unavailable(),
    );
    expect(await listContacts(signal(), deps(Response.json({ items: [] })))).toEqual(unavailable());
  });
});

describe('saveContact and removeContact', () => {
  it('reads each fixed error code of a save as the screen explains it', async () => {
    const save = (response: Response) => saveContact({} as never, signal(), deps(response));
    expect(await save(Response.json({ error: 'name_taken' }, { status: 409 }))).toEqual(
      ok('name_taken'),
    );
    expect(await save(Response.json({ error: 'stale_signature' }, { status: 422 }))).toEqual(
      ok('clock'),
    );
    expect(await save(notFound())).toEqual(ok('not_available'));
    expect(
      await save(
        Response.json(
          { contact: { id: 'c1', name: 'x', address: 'y', signedAt: 'z', signature: 's' } },
          { status: 201 },
        ),
      ),
    ).toEqual(ok('saved'));
  });

  it('tells a removed contact from one already gone and from a missing route', async () => {
    const remove = (response: Response) => removeContact('c1', signal(), deps(response));
    expect(await remove(Response.json({ deleted: 'c1' }))).toEqual(ok('removed'));
    expect(await remove(Response.json({ error: 'contact_not_found' }, { status: 404 }))).toEqual(
      ok('gone'),
    );
    expect(await remove(notFound())).toEqual(ok('not_available'));
  });

  it('removes by DELETE on the contact’s own path', async () => {
    const calls = deps(Response.json({ deleted: 'c_1' }));
    await removeContact('c_1', signal(), calls);
    const [path, init] = calls.fetch.mock.calls[0] ?? [];
    expect(path).toBe('/api/contacts/c_1');
    expect(init?.method).toBe('DELETE');
  });

  it('explains every fixed error code with one of the save problems', () => {
    for (const code of Object.keys(CONTACT_ERRORS) as ContactError[]) {
      expect(CONTACT_SAVE_PROBLEMS).toContain(contactSaveProblemOf(code));
    }
  });
});

describe('the Contacts messages', () => {
  it('explain every name, address and save problem in both languages', () => {
    for (const messages of [en.Contacts, hi.Contacts]) {
      expect(Object.keys(messages.nameProblems).sort()).toEqual([...NAME_PROBLEMS].sort());
      expect(Object.keys(messages.addressProblems).sort()).toEqual([...ADDRESS_PROBLEMS].sort());
      expect(Object.keys(messages.saveProblems).sort()).toEqual([...CONTACT_SAVE_PROBLEMS].sort());
    }
    expect(JSON.stringify([en.Contacts, hi.Contacts, en.Sections, hi.Sections])).not.toContain(
      String.fromCodePoint(0x2014),
    );
  });
});
