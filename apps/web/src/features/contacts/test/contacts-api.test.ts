import { describe, expect, it, vi } from 'vitest';
import { ok, unavailable } from '@/features/auth/api-outcome';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { CHANGE_PROBLEMS, changeProblemOf, fetchBook, submitChange } from '../contacts-api';
import { CONTACT_ERRORS, type ContactError } from '../contract';
import { ADDRESS_PROBLEMS, NAME_PROBLEMS } from '../new-contact';
import { UNUSABLE_REASONS } from '../verify-book';

function deps(response: Response) {
  const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(response));
  return { getToken: () => Promise.resolve('token-1'), fetch: fetchImpl };
}

const signal = () => new AbortController().signal;
const notFound = () => Response.json({ error: 'not_found' }, { status: 404 });

describe('fetchBook', () => {
  it('reads the book', async () => {
    const answer = await fetchBook(
      signal(),
      deps(Response.json({ contacts: [], latestChange: null })),
    );
    expect(answer).toEqual(ok({ kind: 'book', book: { contacts: [], latestChange: null } }));
  });

  it.each([
    ['a 404 from a route that does not exist yet', notFound()],
    [
      'a 503 from a route without its database',
      Response.json({ error: 'unavailable' }, { status: 503 }),
    ],
  ])('says contacts are not available yet on %s', async (_case, response) => {
    expect(await fetchBook(signal(), deps(response))).toEqual(ok({ kind: 'not_available' }));
  });

  it('is unavailable for a 500, or a body it can’t read', async () => {
    expect(await fetchBook(signal(), deps(Response.json({}, { status: 500 })))).toEqual(
      unavailable(),
    );
    expect(await fetchBook(signal(), deps(Response.json({ contacts: [] })))).toEqual(unavailable());
  });
});

describe('submitChange', () => {
  it('posts the change to its own path', async () => {
    const calls = deps(Response.json({ change: 1 }, { status: 201 }));
    expect(await submitChange({} as never, signal(), calls)).toEqual(ok('saved'));
    const [path, init] = calls.fetch.mock.calls[0] ?? [];
    expect(path).toBe('/api/contacts/changes');
    expect(init?.method).toBe('POST');
  });

  it('never calls a change saved on an answer it can’t read', async () => {
    const odd = deps(Response.json({ saved: true }));
    expect(await submitChange({} as never, signal(), odd)).toEqual(unavailable());
  });

  it('reads each fixed error code as the screen explains it', async () => {
    const submit = (response: Response) => submitChange({} as never, signal(), deps(response));
    expect(await submit(Response.json({ error: 'change_conflict' }, { status: 409 }))).toEqual(
      ok('changed_elsewhere'),
    );
    expect(await submit(Response.json({ error: 'stale_signature' }, { status: 422 }))).toEqual(
      ok('clock'),
    );
    expect(await submit(notFound())).toEqual(ok('not_available'));
  });

  it('explains every fixed error code with one of the change problems', () => {
    for (const code of Object.keys(CONTACT_ERRORS) as ContactError[]) {
      expect(CHANGE_PROBLEMS).toContain(changeProblemOf(code));
    }
  });
});

describe('the Contacts messages', () => {
  it('explain every name, address and change problem and every unusable book, in both languages', () => {
    for (const messages of [en.Contacts, hi.Contacts]) {
      expect(Object.keys(messages.nameProblems).sort()).toEqual([...NAME_PROBLEMS].sort());
      expect(Object.keys(messages.addressProblems).sort()).toEqual([...ADDRESS_PROBLEMS].sort());
      expect(Object.keys(messages.changeProblems).sort()).toEqual([...CHANGE_PROBLEMS].sort());
      expect(Object.keys(messages.unusable).sort()).toEqual([...UNUSABLE_REASONS].sort());
    }
    expect(JSON.stringify([en.Contacts, hi.Contacts, en.Sections, hi.Sections])).not.toContain(
      String.fromCodePoint(0x2014),
    );
  });
});
