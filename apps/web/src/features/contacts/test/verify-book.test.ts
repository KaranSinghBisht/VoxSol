import { addressBookHash } from '@voxsol/solana/message';
import { describe, expect, it } from 'vitest';
import { verifyBook } from '../verify-book';
import { addressOf, memoryMap, servedBook, servedChange, throwawayWallet } from './helpers';

const MUMMY = { name: 'Mummy', address: addressOf(7) };
const PAPA = { name: 'Papa', address: addressOf(8) };

type Served = readonly { readonly name: string; readonly address: string }[];

describe('verifyBook: a book the wallet signed', () => {
  it('is usable, and this device remembers its change number', async () => {
    const wallet = await throwawayWallet();
    const book = await servedBook(
      [
        { action: 'add', ...MUMMY },
        { action: 'add', ...PAPA },
      ],
      wallet,
    );
    const memory = memoryMap();
    const state = await verifyBook(book, wallet.address, memory);
    expect(state).toMatchObject({ status: 'usable', change: 2 });
    expect(state.status === 'usable' && state.entries.map((entry) => entry.name)).toEqual([
      'Mummy',
      'Papa',
    ]);
    expect(memory.seen.get(wallet.address)?.change).toBe(2);
  });

  it('is usable and empty when never changed, and remembers nothing', async () => {
    const wallet = await throwawayWallet();
    const memory = memoryMap();
    const state = await verifyBook({ contacts: [], latestChange: null }, wallet.address, memory);
    expect(state).toEqual({ status: 'usable', entries: [], change: 0, signedAt: null });
    expect(memory.seen.size).toBe(0);
  });

  it('accepts the contacts in any order the server sends them', async () => {
    const wallet = await throwawayWallet();
    const book = await servedBook(
      [
        { action: 'add', ...MUMMY },
        { action: 'add', ...PAPA },
      ],
      wallet,
    );
    const reversed = { ...book, contacts: [...book.contacts].reverse() };
    expect((await verifyBook(reversed, wallet.address, memoryMap())).status).toBe('usable');
  });
});

describe('verifyBook: a book the server changed', () => {
  it.each([
    ['adds a contact', (c: Served) => [...c, PAPA]],
    ['drops a contact', (c: Served) => c.slice(1)],
    ['changes an address', (c: Served) => c.map((each) => ({ ...each, address: addressOf(9) }))],
    ['changes a name', (c: Served) => c.map((each) => ({ ...each, name: 'Mama' }))],
  ])('is unusable when the server %s', async (_case, change) => {
    const wallet = await throwawayWallet();
    const book = await servedBook([{ action: 'add', ...MUMMY }], wallet);
    const tampered = { ...book, contacts: change(book.contacts) };
    expect(await verifyBook(tampered, wallet.address, memoryMap())).toEqual({
      status: 'unusable',
      reason: 'book_mismatch',
    });
  });

  it('is unusable when the latest change is signed by another key, even naming this wallet', async () => {
    const wallet = await throwawayWallet();
    const stranger = await throwawayWallet();
    const book = await servedBook([{ action: 'add', ...MUMMY }], wallet);
    const latest = book.latestChange;
    if (latest === null) throw new Error('no change');
    const forged = await servedChange(latest, stranger, wallet.address);
    expect(
      await verifyBook({ ...book, latestChange: forged }, wallet.address, memoryMap()),
    ).toEqual({
      status: 'unusable',
      reason: 'signature',
    });
  });

  it('is unusable when a change field was altered after signing', async () => {
    const wallet = await throwawayWallet();
    const book = await servedBook([{ action: 'add', ...MUMMY }], wallet);
    const latest = book.latestChange;
    if (latest === null) throw new Error('no change');
    for (const altered of [
      { change: 7 },
      { action: 'remove' },
      { action: 'replace' },
      { change: 1.5 },
    ]) {
      const served = { ...book, latestChange: { ...latest, ...altered } };
      expect((await verifyBook(served, wallet.address, memoryMap())).status).toBe('unusable');
    }
  });

  it('is unusable with contacts but no change at all', async () => {
    const wallet = await throwawayWallet();
    const served = { contacts: [MUMMY], latestChange: null };
    expect(await verifyBook(served, wallet.address, memoryMap())).toEqual({
      status: 'unusable',
      reason: 'book_mismatch',
    });
  });
});

describe('verifyBook: a book older than this device has seen', () => {
  it('refuses a removed contact brought back by serving the older book', async () => {
    const wallet = await throwawayWallet();
    const memory = memoryMap();
    const older = await servedBook([{ action: 'add', ...MUMMY }], wallet);
    const newer = await servedBook(
      [
        { action: 'add', ...MUMMY },
        { action: 'remove', ...MUMMY },
      ],
      wallet,
    );
    expect((await verifyBook(newer, wallet.address, memory)).status).toBe('usable');
    expect(await verifyBook(older, wallet.address, memory)).toEqual({
      status: 'unusable',
      reason: 'rolled_back',
    });
  });

  it('refuses an emptied, never-changed book once this device has seen a change', async () => {
    const wallet = await throwawayWallet();
    const memory = memoryMap();
    await verifyBook(
      await servedBook([{ action: 'add', ...MUMMY }], wallet),
      wallet.address,
      memory,
    );
    expect(await verifyBook({ contacts: [], latestChange: null }, wallet.address, memory)).toEqual({
      status: 'unusable',
      reason: 'rolled_back',
    });
  });

  it('refuses a second book signed under a change number this device has seen another way', async () => {
    const wallet = await throwawayWallet();
    const memory = memoryMap();
    const one = await servedBook([{ action: 'add', ...MUMMY }], wallet);
    const other = await servedBook([{ action: 'add', ...PAPA }], wallet);
    await verifyBook(one, wallet.address, memory);
    expect((await verifyBook(other, wallet.address, memory)).status).toBe('unusable');
  });

  it('keeps each wallet’s memory apart', async () => {
    const first = await throwawayWallet();
    const second = await throwawayWallet();
    const memory = memoryMap();
    await verifyBook(
      await servedBook(
        [
          { action: 'add', ...MUMMY },
          { action: 'add', ...PAPA },
        ],
        first,
      ),
      first.address,
      memory,
    );
    const theirs = await servedBook([{ action: 'add', ...MUMMY }], second);
    expect((await verifyBook(theirs, second.address, memory)).status).toBe('usable');
  });
});

describe('verifyBook: contacts set aside in a usable book', () => {
  it('sets aside a name that fails today’s rule, signed under an older one', async () => {
    const wallet = await throwawayWallet();
    const contacts = [{ name: 'Papa जी', address: PAPA.address }];
    const bookAfter = (await addressBookHash(contacts)) ?? '';
    const latest = await servedChange(
      { action: 'add', name: 'Papa जी', address: PAPA.address, change: 1, bookAfter },
      wallet,
    );
    const state = await verifyBook({ contacts, latestChange: latest }, wallet.address, memoryMap());
    expect(state.status === 'usable' && state.entries[0]?.setAside).toBe('name_rule');
  });

  it('sets aside both of two names that compare the same', async () => {
    const wallet = await throwawayWallet();
    const contacts = [MUMMY, { name: 'MUMMY', address: PAPA.address }];
    const bookAfter = (await addressBookHash(contacts)) ?? '';
    const latest = await servedChange(
      { action: 'add', name: 'MUMMY', address: PAPA.address, change: 2, bookAfter },
      wallet,
    );
    const state = await verifyBook({ contacts, latestChange: latest }, wallet.address, memoryMap());
    expect(state.status === 'usable' && state.entries.map((entry) => entry.setAside)).toEqual([
      'duplicate',
      'duplicate',
    ]);
  });
});
