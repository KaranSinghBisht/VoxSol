'use client';

import { getAccessToken } from '@privy-io/react-auth';
import type { Address } from '@solana/kit';
import { useCallback, useEffect, useState } from 'react';
import { useSessionReports } from '@/features/auth/session-reports';
import { listContacts, removeContact } from './contacts-api';
import { verifyContacts, type ContactView } from './verify-contacts';

export type ContactsView =
  | { readonly state: 'loading' | 'not_available' | 'failed' }
  | { readonly state: 'ready'; readonly contacts: readonly ContactView[] };

interface Loaded {
  /** Whose list it is: the user and the wallet it was verified against. */
  readonly owner: string;
  readonly view: ContactsView;
}

export interface Contacts {
  readonly view: ContactsView;
  readonly reload: () => void;
  /** Removes one contact and reloads; false if it couldn't. Removing needs no signature. */
  readonly remove: (id: string) => Promise<boolean>;
}

const API = { getToken: getAccessToken };

/** The view of a loaded list: every contact verified in this browser, against `wallet`. */
async function viewOf(
  outcome: Awaited<ReturnType<typeof listContacts>>,
  wallet: Address,
): Promise<ContactsView> {
  if (outcome.kind !== 'ok') return { state: 'failed' };
  if (outcome.value.kind === 'not_available') return { state: 'not_available' };
  return { state: 'ready', contacts: await verifyContacts(outcome.value.contacts, wallet) };
}

/**
 * The signed-in user's address book, loaded from the server and verified
 * against the session's own wallet before any contact counts as usable.
 */
export function useContacts(userId: string, wallet: Address): Contacts {
  const { report } = useSessionReports();
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const owner = `${userId} ${wallet}`;

  useEffect(() => {
    const controller = new AbortController();
    // A load that ends after the user, wallet or attempt changed is dropped.
    const wanted = () => !controller.signal.aborted;
    void listContacts(controller.signal, API).then(async (outcome) => {
      if (!wanted()) return;
      report(userId, outcome);
      const view = await viewOf(outcome, wallet);
      if (wanted()) setLoaded({ owner, view });
    });
    return () => {
      controller.abort();
    };
  }, [owner, attempt, userId, wallet, report]);

  const reload = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  const remove = useCallback(
    async (id: string) => {
      const outcome = await removeContact(id, new AbortController().signal, API);
      report(userId, outcome);
      if (outcome.kind !== 'ok' || outcome.value === 'not_available') return false;
      reload();
      return true;
    },
    [userId, report, reload],
  );

  // A reload keeps showing the last list until the new one is verified; another user's never shows.
  const view: ContactsView = loaded?.owner === owner ? loaded.view : { state: 'loading' };
  return { view, reload, remove };
}
