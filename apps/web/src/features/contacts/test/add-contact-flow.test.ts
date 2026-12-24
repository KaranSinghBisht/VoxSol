import { describe, expect, it } from 'vitest';
import {
  ADD_CONTACT_START,
  addContactAfter,
  type AddContactEvent,
  type AddContactState,
} from '../add-contact-flow';
import type { PreparedChange } from '../book-change';
import { checkNewContact } from '../new-contact';
import { addressOf } from './helpers';

const WALLET = addressOf(1);
const FRIEND = addressOf(7);
const CONTACT = { name: 'Mummy', address: FRIEND };
const CONTEXT = { wallet: WALLET, namesInUse: [] };
const PREPARED: PreparedChange = {
  action: 'add',
  ...CONTACT,
  change: 1,
  bookAfter: '8ec5c3154202827a532eca1c780697592b193ab82d048dee251f9dd9243beaa9',
};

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
const ready: AddContactEvent[] = [...reviewed, { type: 'prepared', prepared: PREPARED }];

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

  it('can’t start signing until the change is prepared', () => {
    expect(after(...reviewed)).toEqual({
      phase: 'reviewing',
      contact: CONTACT,
      prepared: null,
      problem: null,
    });
    expect(after(...reviewed, { type: 'start' }).phase).toBe('reviewing');
  });

  it('reviews, signs, saves, and closes saying which contact was saved', () => {
    expect(after(...ready, { type: 'start' })).toEqual({ phase: 'signing', contact: CONTACT });
    expect(after(...ready, { type: 'start' }, { type: 'signed' })).toEqual({
      phase: 'saving',
      contact: CONTACT,
    });
    expect(after(...ready, { type: 'start' }, { type: 'signed' }, { type: 'saved' })).toEqual({
      phase: 'closed',
      saved: 'Mummy',
    });
  });

  it('goes back to the review with the reason, to be prepared again, when signing or saving fails', () => {
    const signFailure = { step: 'sign', failure: 'cancelled' } as const;
    expect(after(...ready, { type: 'start' }, { type: 'failed', failure: signFailure })).toEqual({
      phase: 'reviewing',
      contact: CONTACT,
      prepared: null,
      problem: signFailure,
    });
    const saveFailure = { step: 'save', problem: 'changed_elsewhere' } as const;
    const saved = after(
      ...ready,
      { type: 'start' },
      { type: 'signed' },
      { type: 'failed', failure: saveFailure },
    );
    expect(saved).toMatchObject({ phase: 'reviewing', prepared: null, problem: saveFailure });
  });

  it('sends a name or address the server refused back to the form, with that field marked', () => {
    const signedThen = [...ready, { type: 'start' }, { type: 'signed' }] as AddContactEvent[];
    const taken = { step: 'save', problem: 'name_taken' } as const;
    expect(after(...signedThen, { type: 'failed', failure: taken })).toEqual({
      phase: 'editing',
      draft: CONTACT,
      nameProblem: 'taken',
      addressProblem: null,
    });
    const own = { step: 'save', problem: 'address_is_wallet' } as const;
    expect(after(...signedThen, { type: 'failed', failure: own })).toMatchObject({
      phase: 'editing',
      addressProblem: 'own_wallet',
    });
  });

  it('ends as saved when the book turns out to hold the contact, and says when only its name is taken', () => {
    const overtaken = (held: boolean) => after(...reviewed, { type: 'overtaken', held });
    expect(overtaken(true)).toEqual({ phase: 'closed', saved: 'Mummy' });
    expect(overtaken(false)).toEqual({
      phase: 'editing',
      draft: CONTACT,
      nameProblem: 'taken',
      addressProblem: null,
    });
    expect(after({ type: 'overtaken', held: true })).toEqual(ADD_CONTACT_START);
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
    const signing = after(...ready, { type: 'start' });
    for (const event of [
      { type: 'close' },
      { type: 'back' },
      { type: 'edit', field: 'name', value: 'x' },
      { type: 'prepared', prepared: PREPARED },
      { type: 'saved' },
      { type: 'start' },
    ] as AddContactEvent[]) {
      expect(addContactAfter(signing, event)).toBe(signing);
    }
    expect(after({ type: 'signed' })).toBe(ADD_CONTACT_START);
  });
});
