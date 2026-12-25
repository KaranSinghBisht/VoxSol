import { ramp } from './screen-view';

/**
 * Which rests the phone is between. The page marks where it should stand
 * and how at each part; scrolling moves it from one to the next.
 */

/** Where the phone is on its way: between two rests, `amount` of the way from the first. */
export interface Between {
  readonly from: number;
  readonly to: number;
  readonly amount: number;
}

/** The phone stands still for the first and last part of each stretch, and moves in between. */
const HOLD = 0.2;

/** `rests` are how far the page is scrolled at each rest, in order; `at` is how far it is now. */
export function betweenRests(rests: readonly number[], at: number): Between {
  const last = Math.max(rests.length - 1, 0);
  const next = rests.findIndex((rest) => rest > at);
  if (next === -1) return { from: last, to: last, amount: 0 };
  if (next === 0) return { from: 0, to: 0, amount: 0 };
  const [start, end] = [rests[next - 1] ?? 0, rests[next] ?? 0];
  const along = (at - start) / Math.max(end - start, 1);
  return { from: next - 1, to: next, amount: ramp(along, HOLD, 1 - HOLD) };
}

/** How fully the phone is at rest `index`: 1 there, 0 once it is well on its way. */
export function presence(between: Between, index: number): number {
  const away =
    between.from === index ? between.amount : between.to === index ? 1 - between.amount : 1;
  return 1 - ramp(away, 0, 0.22);
}

/** A box on the page, in the window's pixels. */
export interface Place {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The box `amount` of the way from one to another, by its middle and its size. */
export function mixPlaces(from: Place, to: Place, amount: number): Place {
  const mix = (a: number, b: number) => a + (b - a) * amount;
  return {
    x: mix(from.x, to.x),
    y: mix(from.y, to.y),
    width: mix(from.width, to.width),
    height: mix(from.height, to.height),
  };
}

/** Moves `value` towards `goal`, the same way at any frame rate. */
export function ease(value: number, goal: number, rate: number, elapsed: number): number {
  const next = goal + (value - goal) * Math.exp(-rate * elapsed);
  return Math.abs(next - goal) < 1e-4 ? goal : next;
}
