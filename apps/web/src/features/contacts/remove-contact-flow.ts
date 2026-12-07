import type { ChangeFailure } from './add-contact-flow';
import type { PreparedChange } from './book-change';
import type { BookEntry } from './verify-book';

/**
 * Removing a contact, one at a time: confirming (the contact named in full,
 * while the signed change is prepared), signing, saving. Removing is a
 * signed change like adding, so it asks for the passkey. A failure goes
 * back to the confirmation with the reason.
 */
export type RemoveState =
  | { readonly phase: 'idle' }
  | {
      readonly phase: 'confirming';
      readonly entry: BookEntry;
      readonly prepared: PreparedChange | null;
      readonly problem: ChangeFailure | null;
    }
  | { readonly phase: 'signing' | 'saving'; readonly entry: BookEntry };

export type RemoveEvent =
  | { readonly type: 'ask'; readonly entry: BookEntry }
  | { readonly type: 'prepared'; readonly prepared: PreparedChange | null }
  | { readonly type: 'cancel' }
  | { readonly type: 'start' }
  | { readonly type: 'signed' }
  | { readonly type: 'failed'; readonly failure: ChangeFailure }
  | { readonly type: 'saved' };

export const REMOVE_START: RemoveState = { phase: 'idle' };

function confirming(entry: BookEntry, problem: ChangeFailure | null = null): RemoveState {
  return { phase: 'confirming', entry, prepared: null, problem };
}

/** The removal after `event`. Anything out of turn changes nothing. */
export function removeAfter(state: RemoveState, event: RemoveEvent): RemoveState {
  switch (event.type) {
    case 'ask':
      return state.phase === 'idle' || state.phase === 'confirming'
        ? confirming(event.entry)
        : state;
    case 'prepared':
      return state.phase === 'confirming' ? { ...state, prepared: event.prepared } : state;
    case 'cancel':
      return state.phase === 'confirming' ? REMOVE_START : state;
    case 'start':
      if (state.phase !== 'confirming' || state.prepared === null) return state;
      return { phase: 'signing', entry: state.entry };
    case 'signed':
      return state.phase === 'signing' ? { phase: 'saving', entry: state.entry } : state;
    case 'failed':
      if (state.phase !== 'signing' && state.phase !== 'saving') return state;
      return confirming(state.entry, event.failure);
    case 'saved':
      return state.phase === 'saving' ? REMOVE_START : state;
  }
}
