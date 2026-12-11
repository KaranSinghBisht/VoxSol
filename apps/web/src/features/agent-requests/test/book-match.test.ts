import { describe, expect, it } from 'vitest';
import { matchContact } from '../book-match';
import { OTHER, RAVI, book, entry, sendRequest } from './fixtures';

const asked = sendRequest();

describe('the signed address book', () => {
  it('matches a payable contact with the same name and the same address, skipping one set aside', () => {
    const match = matchContact(
      book([
        entry('Old', RAVI, 'duplicate'),
        entry('Ravi', RAVI),
        entry('Set', OTHER, 'name_rule'),
      ]),
      asked,
    );
    expect(match).toEqual({ ok: true, name: 'Ravi', address: RAVI, index: 0 });
  });

  it('refuses a renamed contact, a changed address, and a removed contact', () => {
    expect(matchContact(book([entry('Rahul', RAVI)]), asked).ok).toBe(false);
    expect(matchContact(book([entry('Ravi', OTHER)]), asked).ok).toBe(false);
    expect(matchContact(book([]), asked)).toEqual({ ok: false, reason: 'missing' });
  });

  it('refuses a contact that is set aside even when the name and address are the same', () => {
    expect(matchContact(book([entry('Ravi', RAVI, 'name_rule')]), asked)).toEqual({
      ok: false,
      reason: 'missing',
    });
  });

  it('refuses a book that has not loaded, one that failed to verify, and one that is unusable', () => {
    expect(matchContact({ state: 'loading' }, asked)).toEqual({ ok: false, reason: 'loading' });
    expect(matchContact({ state: 'not_available' }, asked)).toEqual({
      ok: false,
      reason: 'loading',
    });
    expect(matchContact({ state: 'failed' }, asked)).toEqual({ ok: false, reason: 'failed' });
    expect(matchContact({ state: 'verified', book: { status: 'unusable' } }, asked)).toEqual({
      ok: false,
      reason: 'unusable',
    });
  });
});
