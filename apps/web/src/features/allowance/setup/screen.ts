import { setupOffers, type SetupPhase, type SetupState } from './model';
import type { ResumeLanding } from './resume';

export type LandingView = ResumeLanding | 'hidden' | 'quiet';

export type SetupScreen =
  | 'hidden'
  | 'quiet'
  | 'card'
  | 'intro'
  | 'who'
  | 'amount'
  | 'check'
  | 'approve'
  | 'again'
  | 'exits'
  | 'done'
  | 'confirming'
  | 'uncertain'
  | 'retry'
  | 'paused';

function scanned(phase: SetupPhase, landing: LandingView): SetupScreen | null {
  if (phase !== 'confirming' && phase !== 'uncertain') return null;
  if (landing === 'halfway' || landing === 'follow') return 'exits';
  if (phase === 'uncertain') return landing === 'ready' ? 'exits' : 'uncertain';
  return landing === 'ready' ? 'done' : 'confirming';
}

/**
 * A reload that still has a journal row, or a scan that found roles or
 * money, shows the exits. An empty account is not half-built. Ready waits
 * for a fresh scan. An allowance that already matches is not this slice's
 * to manage. The card waits until the scan has found nothing. `paused` is
 * swig-changed.ts's answer, and never takes the place of the exits.
 */
export function setupScreen(
  landing: LandingView,
  phase: SetupPhase,
  permitFailed = false,
  paused = false,
): SetupScreen {
  if (landing === 'hidden') return 'hidden';
  if (phase === 'halfway') return 'exits';
  if (landing === 'quiet') return 'quiet';
  if (landing === 'follow' || landing === 'halfway') return 'exits';
  const waiting = scanned(phase, landing);
  if (waiting !== null) return waiting;
  if (paused && landing !== 'ready' && phase !== 'card') return 'paused';
  if (permitFailed && phase === 'approve') return 'retry';
  if (landing === 'ready') return 'hidden';
  if (phase === 'card') return 'card';
  return phase;
}

/** A failed permit load offers another try and both exits. An approval offers Approve and Cancel. */
export function approveOffers(
  failed: boolean,
): readonly ('approve' | 'again' | 'stop' | 'move_home' | 'cancel')[] {
  if (failed) return ['again', 'stop', 'move_home'];
  return ['approve', 'cancel'];
}

/** The exits screen offers both, including when the reducer was reset by a reload. */
export function visibleOffers(
  screen: SetupScreen,
  state: SetupState,
): readonly ('stop' | 'move_home')[] {
  if (screen === 'exits') return ['stop', 'move_home'];
  return setupOffers(state);
}
