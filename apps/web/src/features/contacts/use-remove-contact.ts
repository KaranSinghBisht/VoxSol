'use client';

import { useEffect, useReducer, type Dispatch } from 'react';
import { nextChange, prepareChange } from './book-change';
import {
  REMOVE_START,
  removeAfter,
  type RemoveEvent,
  type RemoveState,
} from './remove-contact-flow';
import type { UsableBook } from './use-add-contact';
import { useBookChange, type BookChangeOptions } from './use-book-change';
import type { BookEntry } from './verify-book';

export interface RemoveContact {
  readonly state: RemoveState;
  readonly dispatch: Dispatch<RemoveEvent>;
  /** "Remove with your passkey": signs and saves the removal. Call it straight from the tap. */
  readonly confirm: () => void;
}

/** Prepares the removal being confirmed, and again whenever the book changes. */
function usePreparedRemove(state: RemoveState, book: UsableBook, dispatch: Dispatch<RemoveEvent>) {
  const confirming = state.phase === 'confirming' ? state : null;
  const entry: BookEntry | null = confirming?.entry ?? null;
  const stale = confirming !== null && confirming.prepared?.change !== book.change + 1;
  useEffect(() => {
    if (!stale || entry === null) return;
    let current = true;
    const edit = { action: 'remove', name: entry.name, address: entry.address } as const;
    void prepareChange(book, edit).then((prepared) => {
      // Null: the contact is no longer in the book, so there is nothing to remove.
      if (current)
        dispatch(prepared === null ? { type: 'cancel' } : { type: 'prepared', prepared });
    });
    return () => {
      current = false;
    };
  }, [stale, entry, book, dispatch]);
}

/** Removing a contact: a signed change, so it asks for the passkey like adding one. */
export function useRemoveContact(
  options: BookChangeOptions & { readonly book: UsableBook },
): RemoveContact {
  const { signer, book } = options;
  const [flow, dispatch] = useReducer(removeAfter, REMOVE_START);
  const run = useBookChange(options);
  usePreparedRemove(flow, book, dispatch);
  const state: RemoveState =
    flow.phase === 'confirming' ? { ...flow, prepared: nextChange(flow.prepared, options) } : flow;

  const confirm = () => {
    if (state.phase !== 'confirming' || state.prepared === null || signer.status !== 'ready') {
      return;
    }
    dispatch({ type: 'start' });
    run(state.prepared, dispatch);
  };
  return { state, dispatch, confirm };
}
