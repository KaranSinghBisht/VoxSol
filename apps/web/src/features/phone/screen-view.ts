/** What the phone's screen shows: how far along each of its parts is, all from 0 to 1. */
export interface ScreenView {
  /** How much of the command has been said, and written out. */
  readonly said: number;
  /** The check's sheet: 0 is below the screen, 1 is up. */
  readonly check: number;
  /** The check's lines, which arrive one after another. */
  readonly lines: number;
  /** The check is being read out: its bars move. */
  readonly reading: number;
  /** Approve is held down. */
  readonly pressed: number;
  /** Green has filled the screen, and the tick is drawn. */
  readonly sent: number;
  /** The check in the few large words that are heard. */
  readonly spoken: number;
}

export const LISTENING: ScreenView = {
  said: 1,
  check: 0,
  lines: 0,
  reading: 0,
  pressed: 0,
  sent: 0,
  spoken: 0,
};
export const CHECKING: ScreenView = { ...LISTENING, check: 1, lines: 1, reading: 1 };
export const SPEAKING: ScreenView = { ...CHECKING, spoken: 1 };
export const SENT: ScreenView = { ...CHECKING, reading: 0, sent: 1 };

/** One payment on the hero's phone, start to end. */
export const LOOP_SECONDS = 12;
/** When each sentence of the headline is the one being played. */
export const BEATS = [
  ['say', 0],
  ['hear', 3.6],
  ['send', 8.2],
] as const;
export type Beat = (typeof BEATS)[number][0];

export const clamp01 = (value: number): number => Math.min(Math.max(value, 0), 1);

/** 0 before `from`, 1 after `to`, easing in and out between them. */
export function ramp(value: number, from: number, to: number): number {
  const t = clamp01((value - from) / (to - from));
  return t * t * (3 - 2 * t);
}

/** Fast at first, then settling: how a sheet comes up. */
export function settle(value: number, from: number, to: number): number {
  return 1 - (1 - clamp01((value - from) / (to - from))) ** 4;
}

/** The screen at a moment of the loop, which runs from said to sent and starts again. */
export function viewAt(seconds: number): ScreenView {
  const t = seconds % LOOP_SECONDS;
  const over = ramp(t, LOOP_SECONDS - 0.5, LOOP_SECONDS);
  return {
    said: clamp01((t - 0.7) / 1.9) * (1 - over),
    check: settle(t, 3.6, 4.5) * (1 - over),
    lines: clamp01((t - 4) / 1.6) * (1 - over),
    reading: ramp(t, 4.6, 5) * (1 - ramp(t, 8, 8.3)),
    pressed: ramp(t, 8.2, 8.4) * (1 - ramp(t, 8.55, 8.75)),
    sent: settle(t, 8.6, 9.5) * (1 - over),
    spoken: 0,
  };
}

/** Which sentence of the headline goes with a moment of the loop. */
export function beatAt(seconds: number): Beat {
  const t = seconds % LOOP_SECONDS;
  return BEATS.findLast(([, from]) => t >= from)?.[0] ?? 'say';
}

/** The view partway from one to another, for the turn from one step to the next. */
export function mixViews(from: ScreenView, to: ScreenView, amount: number): ScreenView {
  const mix = (part: keyof ScreenView) => from[part] + (to[part] - from[part]) * amount;
  return {
    said: mix('said'),
    check: mix('check'),
    lines: mix('lines'),
    reading: mix('reading'),
    pressed: mix('pressed'),
    sent: mix('sent'),
    spoken: mix('spoken'),
  };
}
