import type { SigningFailure } from '@/features/signing/signing-failure';

/** The three statements, each a box the user ticks. */
export const FIRST_USE_BOXES = ['age', 'terms', 'privacy'] as const;
export type FirstUseBox = (typeof FIRST_USE_BOXES)[number];
export type Ticks = Readonly<Record<FirstUseBox, boolean>>;

/**
 * Why the server didn't store the statement, as the screen explains it:
 * - outdated: the documents changed while the page was open;
 * - clock: the signing time was refused, so the device's clock is off;
 * - identity: Privy's identity token was missing, or didn't confirm the
 *   wallet is this account's own;
 * - blocked: VoxSol can't serve this wallet. Final: the screen stops there;
 * - rejected: anything else the server refused about it;
 * - slow_down: too many tries;
 * - unavailable: no usable answer;
 * - region: Privy does not serve this place. The sign-in button is already
 *   hidden; this is the same sentence if first use is reached.
 */
export const SAVE_PROBLEMS = [
  'outdated',
  'clock',
  'identity',
  'blocked',
  'rejected',
  'slow_down',
  'unavailable',
  'region',
] as const;
export type SaveProblem = (typeof SAVE_PROBLEMS)[number];

export type FirstUseProblem =
  | { readonly step: 'sign'; readonly failure: SigningFailure }
  | { readonly step: 'save'; readonly problem: SaveProblem };

/**
 * The first-use screen: tick the three boxes, then sign with the passkey,
 * then save. A failure goes back to the boxes, still ticked, with what went
 * wrong; nothing restarts on its own. A blocked wallet ends it: `blocked`
 * offers no way forward but support and signing out.
 */
export type FirstUseState =
  | {
      readonly phase: 'ticking';
      readonly ticks: Ticks;
      readonly problem: FirstUseProblem | null;
    }
  | { readonly phase: 'signing' | 'saving' | 'done' | 'blocked'; readonly ticks: Ticks };

export type FirstUseEvent =
  | { readonly type: 'tick'; readonly box: FirstUseBox; readonly ticked: boolean }
  | { readonly type: 'start' }
  | { readonly type: 'signed' }
  | { readonly type: 'sign_failed'; readonly failure: SigningFailure }
  | { readonly type: 'saved' }
  | { readonly type: 'save_failed'; readonly problem: SaveProblem };

export const FIRST_USE_START: FirstUseState = {
  phase: 'ticking',
  ticks: { age: false, terms: false, privacy: false },
  problem: null,
};

export function allTicked(ticks: Ticks): boolean {
  return FIRST_USE_BOXES.every((box) => ticks[box]);
}

/** The screen after `event`. Anything out of turn changes nothing. */
export function firstUseAfter(state: FirstUseState, event: FirstUseEvent): FirstUseState {
  switch (event.type) {
    case 'tick':
      if (state.phase !== 'ticking') return state;
      return { ...state, ticks: { ...state.ticks, [event.box]: event.ticked } };
    case 'start':
      if (state.phase !== 'ticking' || !allTicked(state.ticks)) return state;
      return { phase: 'signing', ticks: state.ticks };
    case 'signed':
      return state.phase === 'signing' ? { phase: 'saving', ticks: state.ticks } : state;
    case 'sign_failed':
      if (state.phase !== 'signing') return state;
      return {
        phase: 'ticking',
        ticks: state.ticks,
        problem: { step: 'sign', failure: event.failure },
      };
    case 'saved':
      return state.phase === 'saving' ? { phase: 'done', ticks: state.ticks } : state;
    case 'save_failed':
      if (state.phase !== 'saving') return state;
      if (event.problem === 'blocked') return { phase: 'blocked', ticks: state.ticks };
      return {
        phase: 'ticking',
        ticks: state.ticks,
        problem: { step: 'save', problem: event.problem },
      };
  }
}
