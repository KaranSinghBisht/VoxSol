import type { SigningFailure } from '@/features/signing/signing-failure';
import type { AddressProblem, NameProblem, NewContact, NewContactCheck } from './new-contact';

/** Why the server didn't save the contact, as the screen explains it. */
export const CONTACT_SAVE_PROBLEMS = [
  'name_taken',
  'address_is_wallet',
  'limit_reached',
  'address_blocked',
  'onboarding_required',
  'clock',
  'rejected',
  'slow_down',
  'not_available',
  'unavailable',
] as const;
export type ContactSaveProblem = (typeof CONTACT_SAVE_PROBLEMS)[number];

export type AddProblem =
  | { readonly step: 'sign'; readonly failure: SigningFailure }
  | { readonly step: 'save'; readonly problem: ContactSaveProblem };

export interface Draft {
  readonly name: string;
  readonly address: string;
}

/**
 * Adding a contact: closed; editing (a name and a pasted address, with what
 * is wrong with them); reviewing (the address in full and in short, to
 * compare with the source); signing; saving. A failure to sign or save goes
 * back to the review with the reason, except a name or address the server
 * refused, which goes back to editing with that field marked.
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
      readonly problem: AddProblem | null;
    }
  | { readonly phase: 'signing' | 'saving'; readonly contact: NewContact };

export type AddContactEvent =
  | { readonly type: 'open' }
  | { readonly type: 'close' }
  | { readonly type: 'edit'; readonly field: keyof Draft; readonly value: string }
  | { readonly type: 'review'; readonly check: NewContactCheck }
  | { readonly type: 'back' }
  | { readonly type: 'start' }
  | { readonly type: 'signed' }
  | { readonly type: 'sign_failed'; readonly failure: SigningFailure }
  | { readonly type: 'saved' }
  | { readonly type: 'save_failed'; readonly problem: ContactSaveProblem };

export const ADD_CONTACT_START: AddContactState = { phase: 'closed', saved: null };

function editing(
  draft: Draft,
  nameProblem: NameProblem | null = null,
  addressProblem: AddressProblem | null = null,
): AddContactState {
  return { phase: 'editing', draft, nameProblem, addressProblem };
}

/** A save the server refused for the name or the address goes back to that field. */
function afterSaveFailure(contact: NewContact, problem: ContactSaveProblem): AddContactState {
  if (problem === 'name_taken') return editing(contact, 'taken');
  if (problem === 'address_is_wallet') return editing(contact, null, 'own_wallet');
  return { phase: 'reviewing', contact, problem: { step: 'save', problem } };
}

function whileEditing(state: AddContactState, event: AddContactEvent): AddContactState {
  if (state.phase !== 'editing') return state;
  if (event.type === 'edit') return editing({ ...state.draft, [event.field]: event.value });
  if (event.type !== 'review') return state;
  if (event.check.ok) return { phase: 'reviewing', contact: event.check.contact, problem: null };
  return editing(state.draft, event.check.name, event.check.address);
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
    case 'back':
      return state.phase === 'reviewing' ? editing(state.contact) : state;
    case 'start':
      return state.phase === 'reviewing' ? { phase: 'signing', contact: state.contact } : state;
    case 'signed':
      return state.phase === 'signing' ? { phase: 'saving', contact: state.contact } : state;
    case 'sign_failed':
      if (state.phase !== 'signing') return state;
      return {
        phase: 'reviewing',
        contact: state.contact,
        problem: { step: 'sign', failure: event.failure },
      };
    case 'saved':
      return state.phase === 'saving' ? { phase: 'closed', saved: state.contact.name } : state;
    case 'save_failed':
      return state.phase === 'saving' ? afterSaveFailure(state.contact, event.problem) : state;
  }
}
