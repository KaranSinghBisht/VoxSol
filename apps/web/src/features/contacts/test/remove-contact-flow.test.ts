import { describe, expect, it } from 'vitest';
import type { PreparedChange } from '../book-change';
import {
  REMOVE_START,
  removeAfter,
  type RemoveEvent,
  type RemoveState,
} from '../remove-contact-flow';
import { addressOf } from './helpers';

const ENTRY = { name: 'Mummy', address: addressOf(7), setAside: null };
const PREPARED: PreparedChange = {
  action: 'remove',
  name: 'Mummy',
  address: addressOf(7),
  change: 3,
  bookAfter: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
};

function after(...events: RemoveEvent[]): RemoveState {
  return events.reduce(removeAfter, REMOVE_START);
}

describe('the remove-contact flow', () => {
  it('asks, waits for the prepared change, signs, saves, and goes back to idle', () => {
    expect(after({ type: 'ask', entry: ENTRY })).toEqual({
      phase: 'confirming',
      entry: ENTRY,
      prepared: null,
      problem: null,
    });
    expect(after({ type: 'ask', entry: ENTRY }, { type: 'start' }).phase).toBe('confirming');
    const ready = [
      { type: 'ask', entry: ENTRY },
      { type: 'prepared', prepared: PREPARED },
    ] as RemoveEvent[];
    expect(after(...ready, { type: 'start' })).toEqual({ phase: 'signing', entry: ENTRY });
    expect(after(...ready, { type: 'start' }, { type: 'signed' })).toEqual({
      phase: 'saving',
      entry: ENTRY,
    });
    expect(after(...ready, { type: 'start' }, { type: 'signed' }, { type: 'saved' })).toEqual(
      REMOVE_START,
    );
  });

  it('goes back to the confirmation with the reason when signing or saving fails', () => {
    const failure = { step: 'save', problem: 'changed_elsewhere' } as const;
    const state = after(
      { type: 'ask', entry: ENTRY },
      { type: 'prepared', prepared: PREPARED },
      { type: 'start' },
      { type: 'failed', failure },
    );
    expect(state).toEqual({ phase: 'confirming', entry: ENTRY, prepared: null, problem: failure });
  });

  it('cancels only while confirming, and ignores events out of turn', () => {
    expect(after({ type: 'ask', entry: ENTRY }, { type: 'cancel' })).toEqual(REMOVE_START);
    const signing = after(
      { type: 'ask', entry: ENTRY },
      { type: 'prepared', prepared: PREPARED },
      { type: 'start' },
    );
    for (const event of [
      { type: 'cancel' },
      { type: 'ask', entry: ENTRY },
      { type: 'saved' },
    ] as RemoveEvent[]) {
      expect(removeAfter(signing, event)).toBe(signing);
    }
    expect(after({ type: 'signed' })).toBe(REMOVE_START);
  });
});
