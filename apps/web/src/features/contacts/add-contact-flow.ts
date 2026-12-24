import type { SigningFailure } from '@/features/signing/signing-failure';
import type { PreparedChange } from './book-change';
import type { ChangeProblem } from './contacts-api';
import type { AddressProblem, NameProblem, NewContact, NewContactCheck } from './new-contact';

export type ChangeFailure =
  | { readonly step: 'sign'; readonly failure: SigningFailure }
  | { readonly step: 'save'; readonly problem: ChangeProblem };

export interface Draft {
  readonly name: string;
  readonly address: string;
}

/**
 * Adding a contact: closed; editing (a name and a pasted address, with what
 * is wrong with them); reviewing (the address in full and in short, to
 * compare with the source, while the signed change is prepared); signing;
 * saving. A failure to sign or save goes back to the review with the
 * reason, except a name or address the server refused, which goes back to
 * editing with that field marked.
 */
export type AddContactState =
  | { readonly phase: 'closed'; readonly saved: string | null }
  | {
      readonly phase: 'editing';
      readonly draft: Draft;
      readonly nameProblem: NameProblem | null;
      readonly addressProblem: AddressProblem | null;
    }
  | {
      readonly phase: 'reviewing';
      readonly contact: NewContact;
      /** The change to sign, once prepared; null until then, or after the book changed. */
      readonly prepared: PreparedChange | null;
      readonly problem: ChangeFailure | null;
    }
  | { readonly phase: 'signing' | 'saving'; readonly contact: NewContact };

export type AddContactEvent =
  | { readonly type: 'open' }
  | { readonly type: 'close' }
  | { readonly type: 'edit'; readonly field: keyof Draft; readonly value: string }
  | { readonly type: 'review'; readonly check: NewContactCheck }
  | { readonly type: 'prepared'; readonly prepared: PreparedChange | null }
  | { readonly type: 'back' }
  /** The book changed and the contact can't be added any more: because it holds it, or its name. */
  | { readonly type: 'overtaken'; readonly held: boolean }
  | { readonly type: 'start' }
  | { readonly type: 'signed' }
  | { readonly type: 'failed'; readonly failure: ChangeFailure }
  | { readonly type: 'saved' };

export const ADD_CONTACT_START: AddContactState = { phase: 'closed', saved: null };

function editing(
  draft: Draft,
  nameProblem: NameProblem | null = null,
  addressProblem: AddressProblem | null = null,
): AddContactState {
  return { phase: 'editing', draft, nameProblem, addressProblem };
}

function reviewing(contact: NewContact, problem: ChangeFailure | null = null): AddContactState {
  return { phase: 'reviewing', contact, prepared: null, problem };
}

/** A failure goes back to the review, or to the form for a name or address the server refused. */
function afterFailure(contact: NewContact, failure: ChangeFailure): AddContactState {
  if (failure.step === 'save' && failure.problem === 'name_taken') return editing(contact, 'taken');
  if (failure.step === 'save' && failure.problem === 'address_is_wallet') {
    return editing(contact, null, 'own_wallet');
  }
  return reviewing(contact, failure);
}

function whileEditing(state: AddContactState, event: AddContactEvent): AddContactState {
  if (state.phase !== 'editing') return state;
  if (event.type === 'edit') return editing({ ...state.draft, [event.field]: event.value });
  if (event.type !== 'review') return state;
  if (event.check.ok) return reviewing(event.check.contact);
  return editing(state.draft, event.check.name, event.check.address);
}

function whileReviewing(state: AddContactState, event: AddContactEvent): AddContactState {
  if (state.phase !== 'reviewing') return state;
  switch (event.type) {
    case 'prepared':
      return { ...state, prepared: event.prepared };
    case 'back':
      return editing(state.contact);
    case 'overtaken':
      return event.held
        ? { phase: 'closed', saved: state.contact.name }
        : editing(state.contact, 'taken');
    case 'start':
      return state.prepared === null ? state : { phase: 'signing', contact: state.contact };
    default:
      return state;
  }
}

/** The flow after `event`. Anything out of turn changes nothing. */
export function addContactAfter(state: AddContactState, event: AddContactEvent): AddContactState {
  switch (event.type) {
    case 'open':
      return state.phase === 'closed' ? editing({ name: '', address: '' }) : state;
    case 'close':
      return state.phase === 'editing' || state.phase === 'reviewing' ? ADD_CONTACT_START : state;
    case 'edit':
    case 'review':
      return whileEditing(state, event);
    case 'prepared':
    case 'back':
    case 'overtaken':
    case 'start':
      return whileReviewing(state, event);
    case 'signed':
      return state.phase === 'signing' ? { phase: 'saving', contact: state.contact } : state;
    case 'failed':
      if (state.phase !== 'signing' && state.phase !== 'saving') return state;
      return afterFailure(state.contact, event.failure);
    case 'saved':
      return state.phase === 'saving' ? { phase: 'closed', saved: state.contact.name } : state;
  }
}
