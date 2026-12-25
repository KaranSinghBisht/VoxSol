import { describe, expect, it } from 'vitest';
import { lookOf } from '../live-screen';
import { CHECKING, LISTENING, SENT, SPEAKING } from '../screen-view';

describe('whether the screen has to be drawn again', () => {
  it.each([
    ['sent', SENT],
    ['a check nobody is reading out', { ...CHECKING, reading: 0 }],
  ])('is no while nothing on it moves: %s', (_, view) => {
    expect(lookOf(view, 3)).toBe(lookOf(view, 8));
  });

  it.each([
    ['listening', LISTENING],
    ['a check being read out', CHECKING],
    ['the check in large words, being read out', SPEAKING],
  ])('is yes, a few times a second, while something does: %s', (_, view) => {
    expect(lookOf(view, 3)).not.toBe(lookOf(view, 3.1));
    expect(lookOf(view, 3)).toBe(lookOf(view, 3.001));
  });

  it('is yes when any one part has changed, however little it moves by itself', () => {
    for (const part of Object.keys(SENT) as (keyof typeof SENT)[]) {
      expect(lookOf({ ...SENT, [part]: 0.5 }, 3), part).not.toBe(lookOf(SENT, 3));
    }
  });
});
