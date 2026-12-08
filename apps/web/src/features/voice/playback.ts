import type { VoiceOutcome } from './voice-api';

/** What playback needs from the browser's audio (Web Audio), so tests can pass a fake. */
export interface AudioOut<B> {
  /** Unlocks audio. Called inside the tap: iOS plays only after a user gesture. */
  readonly resume: () => Promise<void>;
  readonly decode: (bytes: Uint8Array) => Promise<B>;
  /** Starts playing; `onEnded` once it finishes by itself. The handle stops it at once. */
  readonly play: (buffer: B, onEnded: () => void) => { readonly stop: () => void };
}

/** Why a spoken preview did not play, as the screen says it. */
export type PlaybackFailure =
  'daily_limit' | 'budget_spent' | 'rate_limited' | 'name_unspoken' | 'unavailable';

export type PlaybackState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'loading' }
  | { readonly phase: 'playing' }
  | { readonly phase: 'failed'; readonly reason: PlaybackFailure };

export interface PlaybackDeps<B> {
  readonly out: AudioOut<B>;
  /** Asks the speak route for the audio. */
  readonly fetchAudio: (signal: AbortSignal) => Promise<VoiceOutcome<Uint8Array>>;
  readonly onChange: (state: PlaybackState) => void;
}

export interface Playback {
  /** Call from the tap itself. Stops anything playing first. */
  readonly start: () => void;
  /** Stops at once: the sound, or the audio still on its way (which then never plays). */
  readonly stop: () => void;
}

function failureOf(outcome: VoiceOutcome<Uint8Array>): PlaybackFailure {
  if (outcome.kind !== 'refused') return 'unavailable';
  if (outcome.code === 'voice_daily_limit') return 'daily_limit';
  if (outcome.code === 'voice_budget_spent') return 'budget_spent';
  if (outcome.code === 'name_unspoken') return 'name_unspoken';
  return outcome.code === 'rate_limited' ? 'rate_limited' : 'unavailable';
}

/**
 * Plays a spoken preview in VoxSol's AI voice: asks the speak route, decodes
 * the MP3 with Web Audio and plays it. Each start or stop begins a new run,
 * and an older run's late answer or end is ignored, so "Stop" is final at
 * once: it stops the sound in the same tap and drops audio still on its way.
 */
export function createPlayback<B>(deps: PlaybackDeps<B>): Playback {
  let run = 0;
  let request: AbortController | null = null;
  let playing: { readonly stop: () => void } | null = null;

  const stop = () => {
    run += 1;
    request?.abort();
    request = null;
    playing?.stop();
    playing = null;
    deps.onChange({ phase: 'idle' });
  };

  const load = async (current: number, signal: AbortSignal) => {
    const outcome = await deps.fetchAudio(signal);
    if (run !== current) return;
    if (outcome.kind !== 'ok') {
      deps.onChange({ phase: 'failed', reason: failureOf(outcome) });
      return;
    }
    let buffer: B;
    try {
      buffer = await deps.out.decode(outcome.value);
    } catch {
      // Audio this browser can't decode: nothing to play, and the words are on screen.
      if (run === current) deps.onChange({ phase: 'failed', reason: 'unavailable' });
      return;
    }
    if (run !== current) return;
    playing = deps.out.play(buffer, () => {
      if (run === current) stop();
    });
    deps.onChange({ phase: 'playing' });
  };

  return {
    start: () => {
      stop();
      const current = run;
      request = new AbortController();
      deps.onChange({ phase: 'loading' });
      void deps.out.resume().catch(() => undefined);
      void load(current, request.signal);
    },
    stop,
  };
}
