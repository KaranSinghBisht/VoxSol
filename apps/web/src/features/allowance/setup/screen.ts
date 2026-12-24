import type { SetupPhase } from './model';
import type { LandingView } from './resume';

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

/**
 * A reload that still has a journal row, or a scan that found roles or
 * money, shows the exits. An empty account is not half-built. A setup is
 * done only once a fresh scan has seen it. An allowance that already matches
 * is not this slice's to manage, nor is one that was stopped: the exit card
 * has both. The card waits until the scan has found nothing. `paused` is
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
  if (landing === 'stopped') return 'hidden';
  if (phase === 'confirming' || phase === 'uncertain') return landing === 'ready' ? 'done' : phase;
  if (phase === 'done') return 'done';
  if (paused && landing !== 'ready' && phase !== 'card') return 'paused';
  if (permitFailed && phase === 'approve') return 'retry';
  if (landing === 'ready') return 'hidden';
  if (phase === 'card') return 'card';
  return phase;
}
