'use client';

import { getAccessToken } from '@privy-io/react-auth';
import type { Address } from '@solana/kit';
import { useCallback, useEffect, useState } from 'react';
import { useSessionReports } from '@/features/auth/session-reports';
import { browserStorage } from '@/ui/browser-storage';
import { localBookMemory, rememberNewest, type BookMemory, type SeenChange } from './book-memory';
import { fetchBook } from './contacts-api';
import { verifyBook, type BookState } from './verify-book';

export type BookView =
  | { readonly state: 'loading' | 'not_available' | 'failed' }
  | { readonly state: 'verified'; readonly book: BookState };

interface Loaded {
  /** Whose book it is: the user and the wallet it was verified against. */
  readonly owner: string;
  /** Which load brought it. */
  readonly attempt: number;
  readonly view: BookView;
}

export interface AddressBook {
  readonly view: BookView;
  /** The last book is on screen while a newer one is on its way. */
  readonly reloading: boolean;
  readonly reload: () => void;
  /** Remembers a change this device just stored, so it never accepts an older book. */
  readonly remember: (seen: SeenChange) => void;
}

const API = { getToken: getAccessToken };

/** An in-memory stand-in where local storage can't be reached: nothing outlives the page. */
function pageMemory(): BookMemory {
  const seen = new Map<string, SeenChange>();
  return {
    read: (wallet) => seen.get(wallet) ?? null,
    write: (wallet, change) => {
      seen.set(wallet, change);
    },
  };
}

let memory: BookMemory | null = null;

/** This browser's memory of each wallet's newest book (book-memory.ts). */
function deviceMemory(): BookMemory {
  if (memory !== null) return memory;
  const storage = browserStorage('localStorage');
  memory = storage === null ? pageMemory() : localBookMemory(storage);
  return memory;
}

async function viewOf(
  outcome: Awaited<ReturnType<typeof fetchBook>>,
  wallet: Address,
): Promise<BookView> {
  if (outcome.kind !== 'ok') return { state: 'failed' };
  if (outcome.value.kind === 'not_available') return { state: 'not_available' };
  return { state: 'verified', book: await verifyBook(outcome.value.book, wallet, deviceMemory()) };
}

/**
 * The signed-in user's address book, loaded from the server and verified
 * in this browser against the session's own wallet and this device's
 * memory before any contact can be used.
 */
export function useAddressBook(userId: string, wallet: Address): AddressBook {
  const { report } = useSessionReports();
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const owner = `${userId} ${wallet}`;

  useEffect(() => {
    const controller = new AbortController();
    // A load that ends after the user, wallet or attempt changed is dropped.
    const wanted = () => !controller.signal.aborted;
    void fetchBook(controller.signal, API).then(async (outcome) => {
      if (!wanted()) return;
      report(userId, outcome);
      const view = await viewOf(outcome, wallet);
      if (wanted()) setLoaded({ owner, attempt, view });
    });
    return () => {
      controller.abort();
    };
  }, [owner, attempt, userId, wallet, report]);

  const reload = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);
  const remember = useCallback(
    (seen: SeenChange) => {
      rememberNewest(deviceMemory(), wallet, seen);
    },
    [wallet],
  );

  // A reload keeps showing the last book until the new one is verified; another user's never shows.
  const shown = loaded?.owner === owner ? loaded : null;
  const view: BookView = shown?.view ?? { state: 'loading' };
  const reloading = shown !== null && shown.attempt !== attempt;
  return { view, reloading, reload, remember };
}
