import { describe, expect, it } from 'vitest';
import { betweenRests, ease, mixPlaces, presence } from '../track';

const RESTS = [100, 900, 1500];

/** How fully the phone is at each rest, for a page scrolled this far. */
const shownAt = (rests: readonly number[], at: number) =>
  rests.map((_, index) => presence(betweenRests(rests, at), index));

describe('where the phone is between its rests', () => {
  it('waits at the first rest before the page reaches it, and at the last one after', () => {
    for (const at of [-300, 0, 99]) {
      expect(betweenRests(RESTS, at)).toEqual({ from: 0, to: 0, amount: 0 });
      expect(shownAt(RESTS, at)).toEqual([1, 0, 0]);
    }
    for (const at of [1500, 1501, 90_000]) {
      expect(betweenRests(RESTS, at)).toEqual({ from: 2, to: 2, amount: 0 });
      expect(shownAt(RESTS, at)).toEqual([0, 0, 1]);
    }
  });

  it('stands wholly at a rest the page is scrolled to exactly', () => {
    expect(shownAt(RESTS, 100)).toEqual([1, 0, 0]);
    expect(shownAt(RESTS, 900)).toEqual([0, 1, 0]);
  });

  it('goes from one rest to the next without turning back, and arrives', () => {
    let before = 0;
    for (let at = 100; at < 900; at += 1) {
      const { from, to, amount } = betweenRests(RESTS, at);
      expect([from, to]).toEqual([0, 1]);
      expect(amount).toBeGreaterThanOrEqual(before);
      before = amount;
    }
    expect(before).toBe(1);
  });

  it('shows the labels of neither rest halfway between two', () => {
    expect(shownAt(RESTS, 500)).toEqual([0, 0, 0]);
  });

  it('stays put on a page with one rest, and asks for nothing on a page with none', () => {
    for (const at of [0, 100, 5000]) {
      expect(betweenRests([100], at)).toEqual({ from: 0, to: 0, amount: 0 });
      expect(betweenRests([], at)).toEqual({ from: 0, to: 0, amount: 0 });
    }
  });

  it('takes two rests at the same scroll without dividing by nothing', () => {
    for (const at of [99, 100, 101]) {
      expect(Number.isFinite(betweenRests([100, 100], at).amount)).toBe(true);
    }
  });
});

describe('the box it stands in on the way', () => {
  it('is the first at the start, the second at the end, and halfway between in the middle', () => {
    const from = { x: 0, y: 100, width: 300, height: 600 };
    const to = { x: 200, y: 0, width: 100, height: 200 };
    expect(mixPlaces(from, to, 0)).toEqual(from);
    expect(mixPlaces(from, to, 1)).toEqual(to);
    expect(mixPlaces(from, to, 0.5)).toEqual({ x: 100, y: 50, width: 200, height: 400 });
  });
});

describe('catching up with the scroll', () => {
  const inSteps = (steps: number, seconds: number) => {
    let value = 0;
    for (let step = 0; step < steps; step += 1) value = ease(value, 800, 11, seconds / steps);
    return value;
  };

  it('ends in the same place after one long picture and many short ones', () => {
    const [slow, usual, fast] = [inSteps(1, 0.25), inSteps(15, 0.25), inSteps(60, 0.25)];
    expect(slow).toBeGreaterThan(0);
    expect(slow).toBeLessThan(800);
    expect(usual).toBeCloseTo(slow, 6);
    expect(fast).toBeCloseTo(slow, 6);
  });

  it('never goes past what it follows, and arrives exactly', () => {
    let value = 0;
    for (let step = 0; step < 300; step += 1) {
      const next = ease(value, 800, 11, 1 / 60);
      expect(next).toBeGreaterThanOrEqual(value);
      expect(next).toBeLessThanOrEqual(800);
      value = next;
    }
    expect(value).toBe(800);
  });

  it('stays where it is when no time has passed', () => {
    expect(ease(40, 800, 11, 0)).toBe(40);
  });
});
