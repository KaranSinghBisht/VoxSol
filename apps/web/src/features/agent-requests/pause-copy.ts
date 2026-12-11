import type { InboxBody } from './inbox-schema';

export type PauseWord = InboxBody['paused'];

export type PauseSentence = 'switchOn' | 'switchUser' | 'switchClient' | 'switchApp';

export interface PauseView {
  readonly on: boolean;
  readonly disabled: boolean;
  readonly sentence: PauseSentence;
}

/**
 * The switch, for someone who has a connected app or a pause.
 * The app's pause cannot be lifted here. A client pause can.
 */
export function pauseView(hasApp: boolean, paused: PauseWord, known: boolean): PauseView | null {
  if (!known) return null;
  if (paused === 'app') return { on: false, disabled: true, sentence: 'switchApp' };
  if (paused === 'client') return { on: false, disabled: false, sentence: 'switchClient' };
  if (paused === 'user') return { on: false, disabled: false, sentence: 'switchUser' };
  if (!hasApp) return null;
  return { on: true, disabled: false, sentence: 'switchOn' };
}

/** What a tap on the switch does. Disabled, or already there, does nothing. */
export function pauseAction(view: PauseView, wantOn: boolean): 'pause' | 'resume' | 'none' {
  if (view.disabled || view.on === wantOn) return 'none';
  return wantOn ? 'resume' : 'pause';
}

export type HomePauseKey = 'pauseHomeUser';

/**
 * The home card's one line, with its one-tap undo: only for the user's own
 * pause. A pause Claude set is lifted from the switch in Connected apps, so
 * nothing under the balance nudges the user to loosen what Claude tightened.
 */
export function homePause(paused: PauseWord): HomePauseKey | null {
  return paused === 'user' ? 'pauseHomeUser' : null;
}
