'use client';

import type { Address } from '@solana/kit';
import { useAddressBook } from '@/features/contacts/use-address-book';
import type { PayableContact } from '@/features/send/command';
import { payableNames } from './read-ask';

export interface AskBook {
  readonly contacts: readonly PayableContact[];
  readonly names: readonly string[];
  readonly namesReady: boolean;
  readonly loading: boolean;
}

/** The contacts this browser verified and the user can pay, and whether they are ready. */
export function useAskBook(userId: string, wallet: Address): AskBook {
  const { view } = useAddressBook(userId, wallet);
  if (view.state !== 'verified' || view.book.status !== 'usable') {
    return { contacts: [], names: [], namesReady: false, loading: view.state === 'loading' };
  }
  const { entries } = view.book;
  return {
    contacts: entries.filter((entry) => entry.setAside === null),
    names: payableNames(entries),
    namesReady: true,
    loading: false,
  };
}
