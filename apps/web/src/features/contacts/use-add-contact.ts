'use client';

import { useEffect, useReducer, type Dispatch } from 'react';
import {
  ADD_CONTACT_START,
  addContactAfter,
  type AddContactEvent,
  type AddContactState,
} from './add-contact-flow';
import { nextChange, prepareChange } from './book-change';
import { checkNewContact, type NewContact } from './new-contact';
import { useBookChange, type BookChangeOptions } from './use-book-change';
import type { BookEntry } from './verify-book';

export interface AddContact {
  readonly state: AddContactState;
  readonly dispatch: Dispatch<AddContactEvent>;
  /** "Review": checks the name and the pasted address. */
  readonly review: () => void;
  /** "Save with your passkey": signs and saves. Call it straight from the tap. */
  readonly save: () => void;
}

const holds = (entries: readonly BookEntry[], { name, address }: NewContact) =>
  entries.some((entry) => entry.name === name && entry.address === address);

/** The verified book a change is made to. */
export interface UsableBook {
  readonly entries: readonly BookEntry[];
  readonly change: number;
}

/**
 * Prepares the change for the contact under review, and again whenever the
 * book it applies to changes. One the book holds by then is saved: its
 * answer was lost, or it was added on another device. One whose name was
 * taken in the meantime goes back to the form, which says so.
 */
function usePreparedAdd(
  state: AddContactState,
  book: UsableBook,
  dispatch: Dispatch<AddContactEvent>,
): void {
  const reviewing = state.phase === 'reviewing' ? state : null;
  const contact: NewContact | null = reviewing?.contact ?? null;
  const stale = reviewing !== null && reviewing.prepared?.change !== book.change + 1;
  useEffect(() => {
    if (!stale || contact === null) return;
    let current = true;
    void prepareChange(book, { action: 'add', ...contact }).then((prepared) => {
      if (!current) return;
      dispatch(
        prepared === null
          ? { type: 'overtaken', held: holds(book.entries, contact) }
          : { type: 'prepared', prepared },
      );
    });
    return () => {
      current = false;
    };
  }, [stale, contact, book, dispatch]);
}

/** The add-contact flow's state and its two actions. */
export function useAddContact(
  options: BookChangeOptions & { readonly book: UsableBook },
): AddContact {
  const { wallet, signer, book } = options;
  const [flow, dispatch] = useReducer(addContactAfter, ADD_CONTACT_START);
  const run = useBookChange(options);
  usePreparedAdd(flow, book, dispatch);
  const state: AddContactState =
    flow.phase === 'reviewing' ? { ...flow, prepared: nextChange(flow.prepared, options) } : flow;

  const review = () => {
    if (state.phase !== 'editing') return;
    const namesInUse = book.entries.map((entry) => entry.name);
    dispatch({ type: 'review', check: checkNewContact(state.draft, { wallet, namesInUse }) });
  };

  const save = () => {
    if (state.phase !== 'reviewing' || state.prepared === null || signer.status !== 'ready') return;
    dispatch({ type: 'start' });
    run(state.prepared, dispatch);
  };

  return { state, dispatch, review, save };
}
