// The hooks behind the contacts section, run with a real signed book: the
// book itself, adding a contact, and removing one.

import type { Address } from '@solana/kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionReportsProvider, useSessionReports } from '@/features/auth/session-reports';
import { readySigner } from '@/features/signing/test/ready-signer';
import type { Signer } from '@/features/signing/use-signer';
import { fakeServer, type Asked } from '@/testing/fake-server';
import { runHook, type RunningHook } from '@/testing/run-hook';
import { useAddContact, type AddContact, type UsableBook } from '../use-add-contact';
import { useAddressBook } from '../use-address-book';
import type { BookChangeOptions } from '../use-book-change';
import { useRemoveContact, type RemoveContact } from '../use-remove-contact';
import type { BookEntry } from '../verify-book';
import { addressOf, servedBook, throwawayWallet, type TestWallet } from './helpers';

vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));

const ASHA = 'did:privy:asha';
const MUMMY = { name: 'Mummy', address: addressOf(7) };
const RAVI = { name: 'Ravi', address: addressOf(8) };
const entry = (contact: typeof MUMMY): BookEntry => ({ ...contact, setAside: null });
const add = (contact: typeof MUMMY) => ({ action: 'add', ...contact }) as const;

let asked: Asked[];
beforeEach(() => {
  asked = fakeServer();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const inSession = (screen: React.ReactNode) => (
  <SessionReportsProvider userId={ASHA}>{screen}</SessionReportsProvider>
);

describe('useAddressBook', () => {
  it('shows a book only once this browser has checked the wallet’s signature on it', async () => {
    const wallet = await throwawayWallet();
    const hook = await runHook(() => useAddressBook(ASHA, wallet.address), undefined, inSession);
    expect(hook.now().view).toEqual({ state: 'loading' });
    expect(asked[0]).toMatchObject({
      path: '/api/contacts',
      authorization: 'Bearer session-token',
    });
    const served = await servedBook([add(MUMMY)], wallet);
    await hook.act(() => asked[0]?.answer(200, served));
    await hook.until(({ view }) => view.state !== 'loading');
    expect(hook.now().view).toMatchObject({
      state: 'verified',
      book: { status: 'usable', entries: [{ name: 'Mummy', address: MUMMY.address }], change: 1 },
    });
  });

  it('refuses a book someone else signed, and an older one than this device has seen', async () => {
    const wallet = await throwawayWallet();
    const stranger = await throwawayWallet();
    const hook = await runHook(() => useAddressBook(ASHA, wallet.address), undefined, inSession);
    const answers = [
      [await servedBook([add(RAVI)], stranger), 'signature'],
      [await servedBook([add(MUMMY), add(RAVI)], wallet), null],
      [await servedBook([add(MUMMY)], wallet), 'rolled_back'],
    ] as const;
    for (const [index, [served, reason]] of answers.entries()) {
      await hook.act(() => asked[index]?.answer(200, served));
      await hook.until(({ view }) => {
        if (view.state !== 'verified') return false;
        return (view.book.status === 'unusable' ? view.book.reason : null) === reason;
      });
      await hook.act(() => {
        hook.now().reload();
      });
    }
  });

  it('remembers a change made here, so an older book is refused after it', async () => {
    const wallet = await throwawayWallet();
    const hook = await runHook(() => useAddressBook(ASHA, wallet.address), undefined, inSession);
    const both = await servedBook([add(MUMMY), add(RAVI)], wallet);
    hook.now().remember({ change: 2, bookAfter: both.latestChange?.bookAfter ?? '' });
    await hook.act(async () => asked[0]?.answer(200, await servedBook([add(MUMMY)], wallet)));
    await hook.until(({ view }) => view.state !== 'loading');
    expect(hook.now().view).toMatchObject({ book: { status: 'unusable', reason: 'rolled_back' } });
  });

  it('keeps the last book on screen while it reloads, and never shows another wallet’s', async () => {
    const [mine, theirs] = [await throwawayWallet(), await throwawayWallet()];
    const hook = await runHook(
      (wallet: Address) => useAddressBook(ASHA, wallet),
      mine.address,
      inSession,
    );
    await hook.act(async () => asked[0]?.answer(200, await servedBook([add(MUMMY)], mine)));
    await hook.until(({ view }) => view.state === 'verified');
    await hook.act(() => {
      hook.now().reload();
    });
    expect([hook.now().view.state, hook.now().reloading, asked.length]).toEqual([
      'verified',
      true,
      2,
    ]);
    await hook.render(theirs.address);
    expect([hook.now().view.state, asked[1]?.dropped()]).toEqual(['loading', true]);
  });

  it('tells a server without contacts, a failure and a refused session apart', async () => {
    const wallet = await throwawayWallet();
    const cases = [
      [503, 'not_available', null],
      [500, 'failed', null],
      [401, 'failed', ASHA],
    ] as const;
    for (const [status, state, refused] of cases) {
      asked = fakeServer();
      const hook = await runHook(
        () => ({
          view: useAddressBook(ASHA, wallet.address).view,
          refused: useSessionReports().refusedUserId,
        }),
        undefined,
        inSession,
      );
      await hook.act(() => asked[0]?.answer(status, {}));
      expect(hook.now()).toEqual({ view: { state }, refused });
    }
  });
});

interface Section {
  readonly book: UsableBook;
  readonly signer: Signer;
  readonly reloading?: boolean;
}

/** The options both change hooks take, with what they reported. */
function changes(wallet: TestWallet) {
  const told = { reloads: 0, remembered: [] as number[] };
  const options = ({
    book,
    signer,
    reloading = false,
  }: Section): BookChangeOptions & { book: UsableBook } => ({
    userId: ASHA,
    wallet: wallet.address,
    signer,
    book,
    reloading,
    remember: ({ change }) => told.remembered.push(change),
    reload: () => (told.reloads += 1),
  });
  return { told, options };
}

const EMPTY: UsableBook = { entries: [], change: 0 };

describe('useAddContact', () => {
  async function reviewing(wallet: TestWallet, signer: Signer, book = EMPTY) {
    const { told, options } = changes(wallet);
    const hook = await runHook<Section, AddContact>(
      (section: Section) => useAddContact(options(section)),
      { book, signer },
      inSession,
    );
    await review(hook);
    return { hook, told };
  }

  /** Types Mummy in and asks for the review, until her change can be signed. */
  async function review(hook: RunningHook<Section, AddContact>) {
    await hook.act(() => {
      hook.now().dispatch({ type: 'open' });
      hook.now().dispatch({ type: 'edit', field: 'name', value: MUMMY.name });
      hook.now().dispatch({ type: 'edit', field: 'address', value: MUMMY.address });
    });
    await hook.act(() => {
      hook.now().review();
    });
    await hook.until(({ state }) => state.phase === 'reviewing' && state.prepared !== null);
  }

  it('signs what was reviewed, saves it, remembers it, and loads the book again', async () => {
    const wallet = await throwawayWallet();
    const signer = readySigner(wallet);
    const { hook, told } = await reviewing(wallet, signer);
    expect(hook.now().state).toMatchObject({
      phase: 'reviewing',
      contact: MUMMY,
      prepared: { action: 'add', change: 1 },
    });
    await hook.act(() => {
      hook.now().save();
    });
    await hook.until(({ state }) => state.phase === 'saving' && asked.length > 0);
    expect(asked[0]).toMatchObject({
      method: 'POST',
      path: '/api/contacts/changes',
      authorization: 'Bearer session-token',
      body: { action: 'add', ...MUMMY, change: 1, wallet: wallet.address },
    });
    await hook.act(() => asked[0]?.answer(201, { change: 1 }));
    expect(hook.now().state).toEqual({ phase: 'closed', saved: 'Mummy' });
    expect(told).toEqual({ reloads: 1, remembered: [1] });
    expect(signer.asked).toBe(1);
  });

  it('prepares the change again when the book moves on during the review', async () => {
    const wallet = await throwawayWallet();
    const signer = readySigner(wallet);
    const { hook } = await reviewing(wallet, signer);
    await hook.render({ book: { entries: [entry(RAVI)], change: 1 }, signer });
    await hook.until(({ state }) => state.phase === 'reviewing' && state.prepared?.change === 2);
    // The name was taken meanwhile, on another device: back to the form.
    const taken = { entries: [entry(RAVI), entry({ ...MUMMY, address: addressOf(9) })], change: 2 };
    await hook.render({ book: taken, signer });
    await hook.until(({ state }) => state.phase === 'editing');
    expect(hook.now().state).toMatchObject({ draft: MUMMY });
    await hook.act(() => {
      hook.now().review();
    });
    expect(hook.now().state).toMatchObject({ phase: 'editing', nameProblem: 'taken' });
  });

  it('never offers a change made for an older book than the one on screen', async () => {
    const wallet = await throwawayWallet();
    const signer = readySigner(wallet);
    const { options } = changes(wallet);
    const offered: (readonly [number, number])[] = [];
    const hook = await runHook<Section, AddContact>(
      (section: Section) => {
        const adding = useAddContact(options(section));
        const prepared = adding.state.phase === 'reviewing' ? adding.state.prepared : null;
        if (prepared !== null) offered.push([section.book.change, prepared.change]);
        return adding;
      },
      { book: EMPTY, signer },
      inSession,
    );
    await review(hook);
    await hook.render({ book: { entries: [entry(RAVI)], change: 1 }, signer });
    await hook.until(({ state }) => state.phase === 'reviewing' && state.prepared?.change === 2);
    expect(offered).toContainEqual([1, 2]);
    expect(offered.filter(([book, change]) => change !== book + 1)).toEqual([]);
  });

  it('signs nothing while the book is loaded again, and can once it is there', async () => {
    const wallet = await throwawayWallet();
    const signer = readySigner(wallet);
    const { hook } = await reviewing(wallet, signer);
    await hook.render({ book: EMPTY, signer, reloading: true });
    expect(hook.now().state).toMatchObject({ phase: 'reviewing', prepared: null });
    await hook.act(() => {
      hook.now().save();
    });
    expect([hook.now().state.phase, signer.asked]).toEqual(['reviewing', 0]);
    await hook.render({ book: EMPTY, signer });
    expect(hook.now().state).toMatchObject({ phase: 'reviewing', prepared: { change: 1 } });
  });

  it('signs nothing until the wallet can, and saves nothing that was not signed', async () => {
    const wallet = await throwawayWallet();
    const notReady = readySigner(wallet, { status: 'no-mfa' });
    const { hook, told } = await reviewing(wallet, notReady);
    await hook.act(() => {
      hook.now().save();
    });
    expect([hook.now().state.phase, notReady.asked]).toEqual(['reviewing', 0]);
    const cancelled = readySigner(wallet, {
      signMessage: () => Promise.resolve({ ok: false, failure: 'cancelled' }),
    });
    await hook.render({ book: EMPTY, signer: cancelled });
    await hook.act(() => {
      hook.now().save();
    });
    expect(hook.now().state).toMatchObject({
      phase: 'reviewing',
      problem: { step: 'sign', failure: 'cancelled' },
    });
    expect([asked.length, told.reloads, told.remembered]).toEqual([0, 0, []]);
  });

  it('loads the book again when another device changed it, but not for other refusals', async () => {
    const wallet = await throwawayWallet();
    for (const [error, status, reloads] of [
      ['change_conflict', 409, 1],
      ['limit_reached', 409, 0],
    ] as const) {
      asked = fakeServer();
      const { hook, told } = await reviewing(wallet, readySigner(wallet));
      await hook.act(() => {
        hook.now().save();
      });
      await hook.until(() => asked.length > 0);
      await hook.act(() => asked[0]?.answer(status, { error }));
      await hook.until(({ state }) => state.phase === 'reviewing');
      expect([hook.now().state.phase, told.reloads, told.remembered]).toEqual([
        'reviewing',
        reloads,
        [],
      ]);
    }
  });
});

describe('useRemoveContact', () => {
  it('asks for the passkey, then saves the removal of exactly that contact', async () => {
    const wallet = await throwawayWallet();
    const { told, options } = changes(wallet);
    const signer = readySigner(wallet);
    const book = { entries: [entry(MUMMY), entry(RAVI)], change: 2 };
    const hook = await runHook<Section, RemoveContact>(
      (section: Section) => useRemoveContact(options(section)),
      { book, signer },
      inSession,
    );
    await hook.act(() => {
      hook.now().confirm();
    });
    expect(signer.asked, 'nothing to remove yet').toBe(0);
    await hook.act(() => {
      hook.now().dispatch({ type: 'ask', entry: entry(RAVI) });
    });
    await hook.until(({ state }) => state.phase === 'confirming' && state.prepared?.change === 3);
    await hook.act(() => {
      hook.now().confirm();
    });
    await hook.until(() => asked.length > 0);
    expect(asked[0]?.body).toMatchObject({ action: 'remove', ...RAVI, change: 3 });
    await hook.act(() => asked[0]?.answer(201, { change: 3 }));
    expect(hook.now().state).toEqual({ phase: 'idle' });
    expect(told).toEqual({ reloads: 1, remembered: [3] });
  });

  it('never offers a removal made for an older book, or while the book is loaded again', async () => {
    const wallet = await throwawayWallet();
    const { options } = changes(wallet);
    const signer = readySigner(wallet);
    const offered: (readonly [number, number])[] = [];
    const hook = await runHook<Section, RemoveContact>(
      (section: Section) => {
        const removing = useRemoveContact(options(section));
        const prepared = removing.state.phase === 'confirming' ? removing.state.prepared : null;
        if (prepared !== null) offered.push([section.book.change, prepared.change]);
        return removing;
      },
      { book: { entries: [entry(RAVI)], change: 1 }, signer },
      inSession,
    );
    await hook.act(() => {
      hook.now().dispatch({ type: 'ask', entry: entry(RAVI) });
    });
    await hook.until(({ state }) => state.phase === 'confirming' && state.prepared?.change === 2);
    const newer = { entries: [entry(MUMMY), entry(RAVI)], change: 2 };
    await hook.render({ book: newer, signer });
    await hook.until(({ state }) => state.phase === 'confirming' && state.prepared?.change === 3);
    expect(offered.filter(([book, change]) => change !== book + 1)).toEqual([]);
    await hook.render({ book: newer, signer, reloading: true });
    await hook.act(() => {
      hook.now().confirm();
    });
    expect([hook.now().state.phase, signer.asked]).toEqual(['confirming', 0]);
  });

  it('steps back when the contact has gone from the book, or the wallet cannot sign', async () => {
    const wallet = await throwawayWallet();
    const { options } = changes(wallet);
    const signer = readySigner(wallet, { status: 'no-mfa' });
    const hook = await runHook<Section, RemoveContact>(
      (section: Section) => useRemoveContact(options(section)),
      { book: { entries: [entry(RAVI)], change: 1 }, signer },
      inSession,
    );
    await hook.act(() => {
      hook.now().dispatch({ type: 'ask', entry: entry(RAVI) });
    });
    await hook.until(({ state }) => state.phase === 'confirming' && state.prepared !== null);
    await hook.act(() => {
      hook.now().confirm();
    });
    expect([hook.now().state.phase, signer.asked]).toEqual(['confirming', 0]);
    await hook.render({ book: { entries: [], change: 2 }, signer });
    await hook.until(({ state }) => state.phase === 'idle');
  });
});
