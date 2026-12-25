import {
  CHECKING,
  LISTENING,
  mixViews,
  ramp,
  SENT,
  SPEAKING,
  type ScreenView,
} from './screen-view';

/** How the phone is held, how far apart it is, and how it is lit. */
export interface Pose {
  /** Tipped back, turned aside, and leaned over, in degrees. */
  readonly tip: number;
  readonly turn: number;
  readonly lean: number;
  /** Its height, as a share of the height of the place it stands in. */
  readonly size: number;
  /** Moved off the middle of its place, as shares of that place. */
  readonly right: number;
  readonly up: number;
  /** How far its layers have come apart, 0 to 1. */
  readonly apart: number;
  /** How far the layers other than the tray have left altogether. */
  readonly bare: number;
  /** How far the things in the tray have risen out of it. */
  readonly lifted: number;
  /** 0 is a bright studio; 1 is a dark one lit by the wave's colours. */
  readonly night: number;
  /** 1 is drawn in dots only. */
  readonly dots: number;
  readonly screen: ScreenView;
  /** 1 plays the whole payment over and over, instead of `screen`. */
  readonly playing: number;
}

const FACING: Pose = {
  tip: 0,
  turn: 0,
  lean: 0,
  size: 1,
  right: 0,
  up: 0,
  apart: 0,
  bare: 0,
  lifted: 0,
  night: 0,
  dots: 0,
  screen: CHECKING,
  playing: 0,
};

/** Once round: the phone turns its back on the way from the first screen to the first step. */
const ROUND = -360;

/** Every place the phone rests on its way down the landing page. */
export const POSES = {
  hero: { ...FACING, tip: -12, turn: -26, lean: 9, size: 0.97, night: 1, playing: 1 },
  say: { ...FACING, tip: -26, turn: ROUND + 24, lean: -8, size: 0.84, screen: LISTENING },
  check: { ...FACING, tip: -4, turn: ROUND - 14, lean: 2, size: 0.84 },
  sent: { ...FACING, tip: -10, turn: ROUND + 20, lean: -5, size: 0.84, screen: SENT },
  speak: {
    ...FACING,
    tip: -6,
    turn: ROUND - 24,
    lean: 5,
    size: 0.84,
    night: 1,
    dots: 1,
    screen: SPEAKING,
  },
  open: { ...FACING, tip: -62, turn: ROUND, lean: -62, size: 0.57, right: -0.1, apart: 1 },
  tray: {
    ...FACING,
    tip: -38,
    turn: ROUND,
    lean: 16,
    size: 1.36,
    up: -0.215,
    apart: 1,
    bare: 1,
    lifted: 1,
  },
  rest: { ...FACING, tip: -12, turn: ROUND - 26, lean: 9, size: 0.95, night: 1, playing: 1 },
} as const satisfies Readonly<Record<string, Pose>>;

export type PoseName = keyof typeof POSES;

export const isPoseName = (name: string | undefined): name is PoseName =>
  name !== undefined && Object.hasOwn(POSES, name);

/**
 * The screen changes at the end that is in dots, where nobody sees it: a
 * payment that was sent must not seem to be taken back on the way.
 */
function screenAmount(from: Pose, to: Pose, amount: number): number {
  if (to.dots > from.dots) return ramp(amount, 0.88, 1);
  if (from.dots > to.dots) return ramp(amount, 0, 0.12);
  return amount;
}

/** The pose `amount` of the way from one to another. */
export function mixPoses(from: Pose, to: Pose, amount: number): Pose {
  if (amount <= 0) return from;
  if (amount >= 1) return to;
  const mix = (part: Exclude<keyof Pose, 'screen'>) =>
    from[part] + (to[part] - from[part]) * amount;
  return {
    tip: mix('tip'),
    turn: mix('turn'),
    lean: mix('lean'),
    size: mix('size'),
    right: mix('right'),
    up: mix('up'),
    apart: mix('apart'),
    bare: mix('bare'),
    lifted: mix('lifted'),
    night: mix('night'),
    dots: mix('dots'),
    playing: mix('playing'),
    screen: mixViews(from.screen, to.screen, screenAmount(from, to, amount)),
  };
}
