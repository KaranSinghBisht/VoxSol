import { describe, expect, it } from 'vitest';
import { loadSanctionsList, parseStoredList, type SanctionsList } from '../sanctions-list';
import { LISTED_SOLANA } from './sdn-fixture';

const LIST: SanctionsList = {
  publishedOn: '2026-12-02',
  fetchedAt: Date.UTC(2026, 11, 7),
  recordCount: 19_630,
  digitalCurrencyAddressCount: 1_082,
  solanaAddresses: [...LISTED_SOLANA],
  unreadableSolanaIds: 0,
};

describe('parseStoredList', () => {
  it('reads back a list stored as JSON', () => {
    expect(parseStoredList(JSON.parse(JSON.stringify(LIST)))).toEqual(LIST);
  });

  it.each([
    ['nothing', null],
    ['a date in another format', { ...LIST, publishedOn: '12/02/2026' }],
    ['an address that is not a Solana key', { ...LIST, solanaAddresses: ['0xe05f529f'] }],
    ['a fetch time that is not a number', { ...LIST, fetchedAt: '2026-12-07' }],
    ['a negative count', { ...LIST, recordCount: -1 }],
    ['a missing field', { ...LIST, unreadableSolanaIds: undefined }],
  ])('refuses %s', (_label, stored) => {
    expect(parseStoredList(stored)).toBeNull();
  });
});

describe('loadSanctionsList', () => {
  it('loads a stored list', async () => {
    await expect(loadSanctionsList({ read: () => Promise.resolve(LIST) })).resolves.toEqual({
      ok: true,
      list: LIST,
    });
  });

  it('says there is no list when the store is empty', async () => {
    await expect(loadSanctionsList({ read: () => Promise.resolve(null) })).resolves.toEqual({
      ok: false,
      reason: 'no_list',
    });
  });

  it('says the list is unavailable when the store fails or holds something else', async () => {
    const failing = { read: () => Promise.reject(new Error('connection refused')) };
    const damaged = { read: () => Promise.resolve({ ...LIST, solanaAddresses: 'all' }) };
    for (const store of [failing, damaged]) {
      await expect(loadSanctionsList(store)).resolves.toEqual({
        ok: false,
        reason: 'list_unavailable',
      });
    }
  });
});
