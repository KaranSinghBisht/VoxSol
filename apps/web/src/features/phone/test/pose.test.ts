import { describe, expect, it } from 'vitest';
import { isPoseName, mixPoses, POSES, type Pose, type PoseName } from '../pose';
import type { ScreenView } from '../screen-view';

const NAMES = Object.keys(POSES) as PoseName[];
const PAIRS = NAMES.flatMap((from) => NAMES.map((to) => [from, to] as const));

/** Every number of a pose but its screen's, by name. */
const numbersOf = (pose: Pose): Record<string, number> =>
  Object.fromEntries(Object.entries(pose).filter(([part]) => part !== 'screen'));

describe('the poses the page asks for by name', () => {
  it('are all known by their names', () => {
    expect(NAMES.length).toBeGreaterThan(0);
    for (const name of NAMES) expect([name, isPoseName(name)]).toEqual([name, true]);
  });

  it('are the only names known', () => {
    for (const name of [undefined, '', 'Hero', 'nowhere', 'toString', '__proto__']) {
      expect([name, isPoseName(name)]).toEqual([name, false]);
    }
  });

  it('hold only numbers that can be drawn, and leave the phone a size', () => {
    for (const name of NAMES) {
      for (const [part, value] of Object.entries(numbersOf(POSES[name]))) {
        expect([name, part, Number.isFinite(value)]).toEqual([name, part, true]);
      }
      expect(POSES[name].size).toBeGreaterThan(0);
    }
  });
});

describe('the way from one pose to another', () => {
  it('is the first at its start and the second at its end', () => {
    for (const [from, to] of PAIRS) {
      expect(mixPoses(POSES[from], POSES[to], 0)).toEqual(POSES[from]);
      expect(mixPoses(POSES[from], POSES[to], 1)).toEqual(POSES[to]);
    }
  });

  it('comes close to each end without a cut, in every part', () => {
    for (const [from, to] of PAIRS) {
      for (const [amount, end] of [
        [1e-9, POSES[from]],
        [1 - 1e-9, POSES[to]],
      ] as const) {
        const near = mixPoses(POSES[from], POSES[to], amount);
        expect(Object.keys(near).sort()).toEqual(Object.keys(end).sort());
        for (const [part, value] of Object.entries(numbersOf(end))) {
          expect(numbersOf(near)[part]).toBeCloseTo(value, 5);
        }
        for (const part of Object.keys(end.screen) as (keyof ScreenView)[]) {
          expect(near.screen[part]).toBeCloseTo(end.screen[part], 5);
        }
      }
    }
  });
});
