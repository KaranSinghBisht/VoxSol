import { addressBookHash, EMPTY_ADDRESS_BOOK_HASH } from '@voxsol/solana/message';
import { expect, it } from 'vitest';
import { ok } from '@/features/auth/api-outcome';
import { signMessageSteps } from '@/features/signing/sign-steps';
import { depsWith, honestSigner } from '@/features/signing/test/signers';
import { isSignedBy } from '@/server/signed-message';
import { prepareChange, runBookChange, type BookEdit } from '../book-change';
import { localBookMemory, rememberNewest } from '../book-memory';
import { BookChangeRequest, BookResponse, bookChangeOf } from '../contract';
import { verifyBook, type BookState } from '../verify-book';
import { addressOf, servedChange, SIGNED_AT, throwawayWallet, type TestWallet } from './helpers';

type Usable = Extract<BookState, { status: 'usable' }>;

function device(wallet: TestWallet) {
  const stored = new Map<string, string>();
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => {
      stored.set(key, value);
    },
  };
  const { signer, steps } = honestSigner(wallet);

  async function read(response: BookResponse): Promise<Usable> {
    const book = await verifyBook(
      BookResponse.parse(response),
      wallet.address,
      localBookMemory(storage),
    );
    if (book.status !== 'usable') throw new Error(book.reason);
    return book;
  }

  async function edit(book: Usable, change: BookEdit) {
    const prepared = await prepareChange(book, change);
    if (!prepared) throw new Error('could not prepare edit');
    const saved: BookChangeRequest[] = [];
    const memory = localBookMemory(storage);
    const outcome = await runBookChange(
      {
        sign: (message) => signMessageSteps(depsWith(signer), message),
        now: () => new Date(SIGNED_AT),
        onSigned: () => steps.push('verified'),
        save: async (request) => {
          const parsed = BookChangeRequest.parse(request);
          expect(await isSignedBy(bookChangeOf(parsed), parsed.signature, wallet.address)).toBe(
            true,
          );
          saved.push(parsed);
          return ok('saved' as const);
        },
        remember: (seen) => {
          rememberNewest(memory, wallet.address, seen);
        },
      },
      wallet.address,
      prepared,
    );
    expect(outcome).toEqual({ ok: true });
    expect(saved).toHaveLength(1);
    expect(memory.read(wallet.address)).toEqual({
      change: book.change + 1,
      bookAfter: prepared.bookAfter,
    });
    return BookChangeRequest.parse(saved[0]);
  }
  return { read, edit, steps };
}

it('verifies the book after each signed step of an address replacement', async () => {
  const { read, edit, steps } = device(await throwawayWallet());
  const first = { name: 'Ravi', address: addressOf(7) };
  const second = { name: 'Ravi', address: addressOf(8) };
  const start = await read({ contacts: [], latestChange: null });
  const add = await edit(start, { action: 'add', ...first });
  const one = await read({ contacts: [first], latestChange: add });
  expect(one.entries).toEqual([{ ...first, setAside: null }]);
  const remove = await edit(one, { action: 'remove', ...first });
  expect(remove.bookAfter).toBe(EMPTY_ADDRESS_BOOK_HASH);
  const two = await read({ contacts: [], latestChange: remove });
  expect(two.entries).toEqual([]);
  const replace = await edit(two, { action: 'add', ...second });
  const three = await read({ contacts: [second], latestChange: replace });
  expect(three.entries).toEqual([{ ...second, setAside: null }]);
  expect([start.change, one.change, two.change, three.change]).toEqual([0, 1, 2, 3]);
  const oneChange = ['mfa', 'sign', 'verified'];
  expect(steps).toEqual([...oneChange, ...oneChange, ...oneChange]);
});

it('keeps a legacy 128-unit book name removable with a signed change', async () => {
  const wallet = await throwawayWallet();
  const { read, edit, steps } = device(wallet);
  const contact = { name: 'अ'.repeat(128), address: addressOf(7) };
  const bookAfter = await addressBookHash([contact]);
  if (bookAfter === null) throw new Error('legacy name did not hash');
  const latestChange = await servedChange(
    { action: 'add', ...contact, change: 1, bookAfter },
    wallet,
  );
  const before = await read({ contacts: [contact], latestChange });
  expect(before.entries[0]?.setAside).toBe('name_rule');
  const removed = await edit(before, { action: 'remove', ...contact });
  expect(removed.name).toBe(contact.name);
  const after = await read({ contacts: [], latestChange: removed });
  expect(after).toMatchObject({ entries: [], change: 2 });
  expect(steps).toEqual(['mfa', 'sign', 'verified']);
});
