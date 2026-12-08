import type { TranscribeAnswer } from './contract';
import { MAX_RECORDING_SECONDS } from './limits';
import type { VoiceOutcome } from './voice-api';

/** A press held this long is "hold to talk": letting go sends. A shorter one is a tap: tap again to send. */
export const HOLD_MS = 500;

/** One recording in progress. */
export interface Microphone {
  /** Stops and gives the WAV to send, or null when there is nothing to send (too short, or it failed). */
  readonly stop: () => Promise<Uint8Array | null>;
  /** Stops and throws the recording away. */
  readonly cancel: () => void;
}

/** Why a turn ended without a reading, as the screen says it. */
export type TalkFailure =
  | 'mic_denied'
  | 'mic_unavailable'
  | 'too_short'
  | 'daily_limit'
  | 'budget_spent'
  | 'rate_limited'
  | 'not_heard'
  | 'unavailable'
  | 'signed_out';

export type TalkState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'opening' }
  | { readonly phase: 'listening'; readonly startedAt: number }
  | { readonly phase: 'sending' }
  | { readonly phase: 'heard'; readonly answer: TranscribeAnswer }
  | { readonly phase: 'failed'; readonly reason: TalkFailure };

export interface TalkDeps {
  /** Opens the microphone. The browser asks for permission here, on the first press only. */
  readonly openMicrophone: () => Promise<Microphone | 'denied' | 'unavailable'>;
  readonly send: (wav: Uint8Array, signal: AbortSignal) => Promise<VoiceOutcome<TranscribeAnswer>>;
  readonly now: () => number;
  /** Runs `task` after `ms`; returns what cancels it. */
  readonly schedule: (task: () => void, ms: number) => () => void;
  readonly onChange: (state: TalkState) => void;
}

export interface PushToTalk {
  /** The button went down (pointer or key). Starts listening, or sends a recording a tap started. */
  readonly down: () => void;
  /** The button came up. Sends when the press was held for HOLD_MS or more. */
  readonly up: () => void;
  /** Stops listening or waiting at once, and throws the recording away. */
  readonly cancel: () => void;
}

const REFUSALS: Readonly<Record<string, TalkFailure>> = {
  voice_daily_limit: 'daily_limit',
  voice_budget_spent: 'budget_spent',
  rate_limited: 'rate_limited',
};

/** What a server answer means for the screen. */
function settled(outcome: VoiceOutcome<TranscribeAnswer>): TalkState {
  if (outcome.kind === 'ok') return { phase: 'heard', answer: outcome.value };
  if (outcome.kind === 'refused') {
    return { phase: 'failed', reason: REFUSALS[outcome.code] ?? 'not_heard' };
  }
  return { phase: 'failed', reason: outcome.kind === 'signed_out' ? 'signed_out' : 'unavailable' };
}

/** One push-to-talk's mutable state, kept in one place so each step is a small function. */
interface Session {
  readonly deps: TalkDeps;
  state: TalkState;
  /** Each turn is a run: answers for an older run are ignored. */
  run: number;
  mic: Microphone | null;
  pressedAt: number | null;
  stopCap: () => void;
  request: AbortController | null;
}

function set(session: Session, next: TalkState): void {
  session.state = next;
  session.deps.onChange(next);
}

async function sendRecording(session: Session): Promise<void> {
  const current = session.run;
  const recording = session.mic;
  session.stopCap();
  session.mic = null;
  session.pressedAt = null;
  if (recording === null) return;
  set(session, { phase: 'sending' });
  const wav = await recording.stop();
  if (session.run !== current) return;
  if (wav === null) {
    set(session, { phase: 'failed', reason: 'too_short' });
    return;
  }
  session.request = new AbortController();
  const outcome = await session.deps.send(wav, session.request.signal);
  if (session.run === current) set(session, settled(outcome));
}

async function listen(session: Session): Promise<void> {
  session.run += 1;
  const current = session.run;
  session.pressedAt = session.deps.now();
  set(session, { phase: 'opening' });
  const opened = await session.deps.openMicrophone();
  if (session.run !== current) {
    if (typeof opened === 'object') opened.cancel();
    return;
  }
  if (opened === 'denied' || opened === 'unavailable') {
    set(session, {
      phase: 'failed',
      reason: opened === 'denied' ? 'mic_denied' : 'mic_unavailable',
    });
    return;
  }
  session.mic = opened;
  set(session, { phase: 'listening', startedAt: session.deps.now() });
  session.stopCap = session.deps.schedule(() => {
    if (session.run === current) void sendRecording(session);
  }, MAX_RECORDING_SECONDS * 1000);
}

function cancelTurn(session: Session): void {
  session.run += 1;
  session.stopCap();
  session.mic?.cancel();
  session.mic = null;
  session.pressedAt = null;
  session.request?.abort();
  session.request = null;
  set(session, { phase: 'idle' });
}

/**
 * Push-to-talk over a microphone and the transcribe route: hold to talk, or
 * tap, talk and tap again; a hard cap of MAX_RECORDING_SECONDS sends by
 * itself; cancel stops at once. Each turn is a run, and anything an older
 * run answers late (the microphone opening, the server) is ignored, so a
 * cancelled turn never comes back on screen. Nothing is retried by itself:
 * every recording sent is one the user made.
 */
export function createPushToTalk(deps: TalkDeps): PushToTalk {
  const session: Session = {
    deps,
    state: { phase: 'idle' },
    run: 0,
    mic: null,
    pressedAt: null,
    stopCap: () => undefined,
    request: null,
  };
  return {
    down: () => {
      const { phase } = session.state;
      if (phase === 'listening') void sendRecording(session);
      else if (phase !== 'opening' && phase !== 'sending') void listen(session);
    },
    up: () => {
      if (session.state.phase !== 'listening') return;
      const { pressedAt } = session;
      if (pressedAt !== null && deps.now() - pressedAt >= HOLD_MS) void sendRecording(session);
      else session.pressedAt = null;
    },
    cancel: () => {
      cancelTurn(session);
    },
  };
}
