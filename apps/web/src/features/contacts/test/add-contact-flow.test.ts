import { describe, expect, it } from 'vitest';
import {
  ADD_CONTACT_START,
  addContactAfter,
  type AddContactEvent,
  type AddContactState,
} from '../add-contact-flow';
import { checkNewContact } from '../new-contact';
import { addressOf } from './helpers';

const WALLET = addressOf(1);
const FRIEND = addressOf(7);
const CONTACT = { name: 'Mummy', address: FRIEND };
const CONTEXT = { wallet: WALLET, namesInUse: [] };

function after(...events: AddContactEvent[]): AddContactState {
  return events.reduce(addContactAfter, ADD_CONTACT_START);
}

const typed: AddContactEvent[] = [
  { type: 'open' },
  { type: 'edit', field: 'name', value: 'Mummy' },
  { type: 'edit', field: 'address', value: FRIEND },
];
const reviewed: AddContactEvent[] = [
  ...typed,
  { type: 'review', check: checkNewContact({ name: 'Mummy', address: FRIEND }, CONTEXT) },
];

describe('the add-contact flow', () => {
  it('opens an empty form and keeps what is typed', () => {
    expect(after(...typed)).toEqual({
      phase: 'editing',
      draft: { name: 'Mummy', address: FRIEND },
      nameProblem: null,
      addressProblem: null,
    });
  });

  it('stays on the form with each problem when the check fails', () => {
    const state = after(typed[0] as AddContactEvent, {
      type: 'review',
      check: checkNewContact({ name: '', address: WALLET }, CONTEXT),
    });
    expect(state).toMatchObject({
      phase: 'editing',
      nameProblem: 'empty',
      addressProblem: 'own_wallet',
    });
  });

  it('reviews, signs, saves, and closes saying which contact was saved', () => {
    expect(after(...reviewed)).toEqual({ phase: 'reviewing', contact: CONTACT, problem: null });
    expect(after(...reviewed, { type: 'start' })).toEqual({ phase: 'signing', contact: CONTACT });
    expect(after(...reviewed, { type: 'start' }, { type: 'signed' })).toEqual({
      phase: 'saving',
      contact: CONTACT,
    });
    expect(after(...reviewed, { type: 'start' }, { type: 'signed' }, { type: 'saved' })).toEqual({
      phase: 'closed',
      saved: 'Mummy',
    });
  });

  it('goes back to the review with the reason when signing or saving fails', () => {
    expect(
      after(...reviewed, { type: 'start' }, { type: 'sign_failed', failure: 'cancelled' }),
    ).toEqual({
      phase: 'reviewing',
      contact: CONTACT,
      problem: { step: 'sign', failure: 'cancelled' },
    });
    const saveFailed = after(
      ...reviewed,
      { type: 'start' },
      { type: 'signed' },
      {
        type: 'save_failed',
        problem: 'not_available',
      },
    );
    expect(saveFailed).toEqual({
      phase: 'reviewing',
      contact: CONTACT,
      problem: { step: 'save', problem: 'not_available' },
    });
  });

  it('sends a name or address the server refused back to the form, with that field marked', () => {
    const signedThen = [...reviewed, { type: 'start' }, { type: 'signed' }] as AddContactEvent[];
    expect(after(...signedThen, { type: 'save_failed', problem: 'name_taken' })).toEqual({
      phase: 'editing',
      draft: CONTACT,
      nameProblem: 'taken',
      addressProblem: null,
    });
    expect(
      after(...signedThen, { type: 'save_failed', problem: 'address_is_wallet' }),
    ).toMatchObject({
      phase: 'editing',
      addressProblem: 'own_wallet',
    });
  });

  it('goes back from the review to the form with the values, and closes from either', () => {
    expect(after(...reviewed, { type: 'back' })).toMatchObject({
      phase: 'editing',
      draft: CONTACT,
    });
    expect(after(...reviewed, { type: 'close' })).toEqual(ADD_CONTACT_START);
    expect(after(...typed, { type: 'close' })).toEqual(ADD_CONTACT_START);
  });

  it('ignores events out of turn: nothing changes while signing', () => {
    const signing = after(...reviewed, { type: 'start' });
    for (const event of [
      { type: 'close' },
      { type: 'back' },
      { type: 'edit', field: 'name', value: 'x' },
      { type: 'saved' },
      { type: 'start' },
    ] as AddContactEvent[]) {
      expect(addContactAfter(signing, event)).toBe(signing);
    }
    expect(after({ type: 'signed' })).toBe(ADD_CONTACT_START);
  });
});
