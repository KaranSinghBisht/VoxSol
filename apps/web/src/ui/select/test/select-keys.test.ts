import { describe, expect, it } from 'vitest';
import { findTyped, stepFor, type KeyPress, type ListNow, type Typing } from '../select-keys';

const TOKENS = ['SOL', 'USDC', 'USDT'];
const QUIET: Typing = { text: '', at: 0 };

function press(key: string, at = 10_000, modified = false): KeyPress {
  return { key, modified, at };
}

function open(active: number, labels = TOKENS): ListNow {
  return { active, selected: 1, labels };
}

function closed(selected = 1, labels = TOKENS): ListNow {
  return { active: null, selected, labels };
}

describe('keys on a closed list', () => {
  it('opens on the chosen option for the arrows, Enter and Space', () => {
    for (const key of ['ArrowDown', 'ArrowUp', 'Enter', ' ']) {
      expect(stepFor(press(key), closed(), QUIET).step).toEqual({ kind: 'open', index: 1 });
    }
  });

  it('opens at an end for Home and End', () => {
    expect(stepFor(press('Home'), closed(), QUIET).step).toEqual({ kind: 'open', index: 0 });
    expect(stepFor(press('End'), closed(), QUIET).step).toEqual({ kind: 'open', index: 2 });
  });

  it('opens on the first option when the value is none of them', () => {
    expect(stepFor(press('ArrowDown'), closed(-1), QUIET).step).toEqual({ kind: 'open', index: 0 });
  });

  it('leaves Escape and Tab alone, so a sheet around it still hears them', () => {
    expect(stepFor(press('Escape'), closed(), QUIET).step).toEqual({ kind: 'none' });
    expect(stepFor(press('Tab'), closed(), QUIET).step).toEqual({ kind: 'none' });
  });

  it('does nothing with no options', () => {
    expect(stepFor(press('ArrowDown'), closed(-1, []), QUIET).step).toEqual({ kind: 'none' });
  });
});

describe('keys on an open list', () => {
  it('moves the highlight and stops at the ends', () => {
    expect(stepFor(press('ArrowDown'), open(1), QUIET).step).toEqual({ kind: 'move', index: 2 });
    expect(stepFor(press('ArrowDown'), open(2), QUIET).step).toEqual({ kind: 'move', index: 2 });
    expect(stepFor(press('ArrowUp'), open(0), QUIET).step).toEqual({ kind: 'move', index: 0 });
    expect(stepFor(press('Home'), open(2), QUIET).step).toEqual({ kind: 'move', index: 0 });
    expect(stepFor(press('End'), open(0), QUIET).step).toEqual({ kind: 'move', index: 2 });
    expect(stepFor(press('PageDown'), open(0), QUIET).step).toEqual({ kind: 'move', index: 2 });
  });

  it('chooses the highlighted option on Enter and Space only', () => {
    expect(stepFor(press('Enter'), open(2), QUIET).step).toEqual({ kind: 'choose', index: 2 });
    expect(stepFor(press(' '), open(0), QUIET).step).toEqual({ kind: 'choose', index: 0 });
  });

  it('closes on Escape and Tab without choosing', () => {
    expect(stepFor(press('Escape'), open(2), QUIET).step).toEqual({ kind: 'close' });
    expect(stepFor(press('Tab'), open(2), QUIET).step).toEqual({ kind: 'close' });
  });
});

describe('typing a name', () => {
  it('never chooses: it opens a closed list on the match', () => {
    const { step, typing } = stepFor(press('s'), closed(1), QUIET);
    expect(step).toEqual({ kind: 'open', index: 0 });
    expect(typing).toEqual({ text: 's', at: 10_000 });
  });

  it('moves the highlight in an open list, to the next match after it', () => {
    expect(stepFor(press('u'), open(1), QUIET).step).toEqual({ kind: 'move', index: 2 });
    expect(stepFor(press('u'), open(2), QUIET).step).toEqual({ kind: 'move', index: 1 });
  });

  it('reads letters typed quickly as one word, and starts again after a pause', () => {
    const first = stepFor(press('u', 1000), open(0), QUIET);
    const second = stepFor(press('s', 1200), open(1), first.typing);
    expect(second.typing.text).toBe('us');
    const later = stepFor(press('s', 5000), open(1), second.typing);
    expect(later.typing.text).toBe('s');
    expect(later.step).toEqual({ kind: 'move', index: 0 });
  });

  it('ignores a shortcut and a letter that matches nothing', () => {
    expect(stepFor(press('s', 10_000, true), closed(), QUIET).step).toEqual({ kind: 'none' });
    expect(stepFor(press('z'), open(0), QUIET).step).toEqual({ kind: 'none' });
  });
});

describe('findTyped', () => {
  const CURRENCIES = ['IDR · Indonesian Rupiah', 'ILS · Israeli New Shekel', 'INR · Indian Rupee'];

  it('finds several letters from the top, whatever their case', () => {
    expect(findTyped(CURRENCIES, 'in', 0)).toBe(2);
    expect(findTyped(CURRENCIES, 'IL', 2)).toBe(1);
  });

  it('cycles through the options that share a first letter', () => {
    expect(findTyped(CURRENCIES, 'i', 0)).toBe(1);
    expect(findTyped(CURRENCIES, 'ii', 2)).toBe(0);
  });

  it('answers -1 for nothing typed, no options or no match', () => {
    expect(findTyped(CURRENCIES, '', 0)).toBe(-1);
    expect(findTyped([], 'i', 0)).toBe(-1);
    expect(findTyped(CURRENCIES, 'x', 0)).toBe(-1);
  });
});
