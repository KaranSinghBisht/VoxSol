import { describe, expect, it } from 'vitest';
import {
  FIRST_USE_START,
  firstUseAfter,
  type FirstUseEvent,
  type FirstUseState,
} from '../first-use-flow';

function after(...events: FirstUseEvent[]): FirstUseState {
  return events.reduce(firstUseAfter, FIRST_USE_START);
}

const tickAll: FirstUseEvent[] = [
  { type: 'tick', box: 'age', ticked: true },
  { type: 'tick', box: 'terms', ticked: true },
  { type: 'tick', box: 'privacy', ticked: true },
];
const ALL = { age: true, terms: true, privacy: true };

describe('the first-use flow', () => {
  it('starts with nothing ticked and no problem', () => {
    expect(FIRST_USE_START).toEqual({
      phase: 'ticking',
      ticks: { age: false, terms: false, privacy: false },
      problem: null,
    });
  });

  it('does not start until all three are ticked', () => {
    const two = after(...tickAll.slice(0, 2), { type: 'start' });
    expect(two.phase).toBe('ticking');
    const unticked = after(
      ...tickAll,
      { type: 'tick', box: 'terms', ticked: false },
      { type: 'start' },
    );
    expect(unticked.phase).toBe('ticking');
  });

  it('goes from ticking to signing to saving to done', () => {
    expect(after(...tickAll, { type: 'start' })).toEqual({ phase: 'signing', ticks: ALL });
    expect(after(...tickAll, { type: 'start' }, { type: 'signed' })).toEqual({
      phase: 'saving',
      ticks: ALL,
    });
    expect(after(...tickAll, { type: 'start' }, { type: 'signed' }, { type: 'saved' })).toEqual({
      phase: 'done',
      ticks: ALL,
    });
  });

  it('goes back to the ticked boxes with the reason when signing fails', () => {
    const state = after(
      ...tickAll,
      { type: 'start' },
      { type: 'sign_failed', failure: 'cancelled' },
    );
    expect(state).toEqual({
      phase: 'ticking',
      ticks: ALL,
      problem: { step: 'sign', failure: 'cancelled' },
    });
  });

  it('goes back to the ticked boxes with the reason when saving fails', () => {
    const state = after(
      ...tickAll,
      { type: 'start' },
      { type: 'signed' },
      { type: 'save_failed', problem: 'outdated' },
    );
    expect(state).toEqual({
      phase: 'ticking',
      ticks: ALL,
      problem: { step: 'save', problem: 'outdated' },
    });
  });

  it('ends in blocked for a wallet VoxSol can not serve: nothing goes back to the boxes', () => {
    const blocked = after(
      ...tickAll,
      { type: 'start' },
      { type: 'signed' },
      { type: 'save_failed', problem: 'blocked' },
    );
    expect(blocked).toEqual({ phase: 'blocked', ticks: ALL });
    expect(firstUseAfter(blocked, { type: 'start' })).toBe(blocked);
    expect(firstUseAfter(blocked, { type: 'tick', box: 'age', ticked: false })).toBe(blocked);
  });

  it('ignores ticks while signing, and events out of turn', () => {
    const signing = after(...tickAll, { type: 'start' });
    expect(firstUseAfter(signing, { type: 'tick', box: 'age', ticked: false })).toBe(signing);
    expect(firstUseAfter(signing, { type: 'saved' })).toBe(signing);
    expect(firstUseAfter(signing, { type: 'start' })).toBe(signing);
    expect(after({ type: 'signed' })).toBe(FIRST_USE_START);
    expect(after({ type: 'save_failed', problem: 'clock' })).toBe(FIRST_USE_START);
  });
});
