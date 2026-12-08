import { describe, expect, it, vi } from 'vitest';
import type { TranscribeAnswer } from '../contract';
import { MAX_RECORDING_SECONDS } from '../limits';
import {
  createPushToTalk,
  HOLD_MS,
  type Microphone,
  type TalkDeps,
  type TalkState,
} from '../push-to-talk';
import type { VoiceOutcome } from '../voice-api';

/** A promise the test settles when it chooses. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const WAV = new Uint8Array([1, 2, 3]);
const HEARD: TranscribeAnswer = {
  transcript: 'Mom ko 5 USDC bhejo',
  withheld: false,
  reading: { type: 'send', contact: 'Mom', token: 'USDC', amount: { value: '5', unit: 'token' } },
  seconds: 2,
};

/** A push-to-talk over fakes: the clock, the timer, the microphone and the server are the test's. */
function harness() {
  let clock = 1_000;
  const states: TalkState[] = [];
  const timers: { task: () => void; ms: number; cancelled: boolean }[] = [];
  const opening = deferred<Microphone | 'denied' | 'unavailable'>();
  const stopping = deferred<Uint8Array | null>();
  const answer = deferred<VoiceOutcome<TranscribeAnswer>>();
  const mic = { stop: vi.fn(() => stopping.promise), cancel: vi.fn() };
  const send = vi.fn<TalkDeps['send']>(() => answer.promise);
  const talk = createPushToTalk({
    openMicrophone: () => opening.promise,
    send,
    now: () => clock,
    schedule: (task, ms) => {
      const timer = { task, ms, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    onChange: (state) => states.push(state),
  });
  const phase = () => states.at(-1)?.phase ?? 'idle';
  const tick = (ms: number) => {
    clock += ms;
  };
  /** Lets every settled promise's continuation run. */
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  return { talk, states, timers, opening, stopping, answer, mic, send, phase, tick, flush };
}

describe('push to talk', () => {
  it('listens on a tap, sends on the next tap, and shows what was heard', async () => {
    const h = harness();
    h.talk.down();
    expect(h.phase()).toBe('opening');
    h.opening.resolve(h.mic);
    await h.flush();
    expect(h.phase()).toBe('listening');
    h.tick(100);
    h.talk.up(); // a tap: keeps listening
    expect(h.phase()).toBe('listening');
    h.talk.down(); // the second tap sends
    expect(h.phase()).toBe('sending');
    h.stopping.resolve(WAV);
    await h.flush();
    expect(h.send).toHaveBeenCalledWith(WAV, expect.any(AbortSignal));
    h.answer.resolve({ kind: 'ok', value: HEARD });
    await h.flush();
    expect(h.states.at(-1)).toEqual({ phase: 'heard', answer: HEARD });
  });

  it('sends when a held press is let go', async () => {
    const h = harness();
    h.talk.down();
    h.opening.resolve(h.mic);
    await h.flush();
    h.tick(HOLD_MS);
    h.talk.up();
    expect(h.phase()).toBe('sending');
    expect(h.mic.stop).toHaveBeenCalledTimes(1);
  });

  it('sends by itself at the hard cap', async () => {
    const h = harness();
    h.talk.down();
    h.opening.resolve(h.mic);
    await h.flush();
    expect(h.timers.map((timer) => timer.ms)).toEqual([MAX_RECORDING_SECONDS * 1000]);
    h.timers[0]?.task();
    expect(h.phase()).toBe('sending');
    expect(h.mic.stop).toHaveBeenCalledTimes(1);
  });

  it('cancels at once, throws the recording away, and ignores the late answer', async () => {
    const h = harness();
    h.talk.down();
    h.opening.resolve(h.mic);
    await h.flush();
    h.talk.down();
    h.stopping.resolve(WAV);
    await h.flush();
    const signal = h.send.mock.calls[0]?.[1];
    h.talk.cancel();
    expect(h.phase()).toBe('idle');
    expect(signal?.aborted).toBe(true);
    h.answer.resolve({ kind: 'ok', value: HEARD });
    await h.flush();
    expect(h.phase()).toBe('idle');
  });

  it('cancels while listening without sending anything, and stops the cap', async () => {
    const h = harness();
    h.talk.down();
    h.opening.resolve(h.mic);
    await h.flush();
    h.talk.cancel();
    expect(h.mic.cancel).toHaveBeenCalledTimes(1);
    expect(h.timers[0]?.cancelled).toBe(true);
    expect(h.send).not.toHaveBeenCalled();
  });

  it('closes a microphone that opens after a cancel', async () => {
    const h = harness();
    h.talk.down();
    h.talk.cancel();
    h.opening.resolve(h.mic);
    await h.flush();
    expect(h.mic.cancel).toHaveBeenCalledTimes(1);
    expect(h.phase()).toBe('idle');
  });

  it.each([
    ['denied', 'mic_denied'],
    ['unavailable', 'mic_unavailable'],
  ] as const)('says so when the microphone is %s', async (answer, reason) => {
    const h = harness();
    h.talk.down();
    h.opening.resolve(answer);
    await h.flush();
    expect(h.states.at(-1)).toEqual({ phase: 'failed', reason });
  });

  it('sends nothing for a recording too short to hold a command', async () => {
    const h = harness();
    h.talk.down();
    h.opening.resolve(h.mic);
    await h.flush();
    h.talk.down();
    h.stopping.resolve(null);
    await h.flush();
    expect(h.states.at(-1)).toEqual({ phase: 'failed', reason: 'too_short' });
    expect(h.send).not.toHaveBeenCalled();
  });

  it.each([
    [{ kind: 'refused', code: 'voice_daily_limit' }, 'daily_limit'],
    [{ kind: 'refused', code: 'voice_budget_spent' }, 'budget_spent'],
    [{ kind: 'refused', code: 'rate_limited' }, 'rate_limited'],
    [{ kind: 'refused', code: 'transcription_failed' }, 'not_heard'],
    [{ kind: 'unavailable' }, 'unavailable'],
    [{ kind: 'signed_out' }, 'signed_out'],
  ] as const)('turns %o into %s', async (outcome, reason) => {
    const h = harness();
    h.talk.down();
    h.opening.resolve(h.mic);
    await h.flush();
    h.talk.down();
    h.stopping.resolve(WAV);
    h.answer.resolve(outcome);
    await h.flush();
    expect(h.states.at(-1)).toEqual({ phase: 'failed', reason });
  });

  it('ignores presses while the microphone opens or the server answers', async () => {
    const h = harness();
    h.talk.down();
    h.talk.down();
    h.opening.resolve(h.mic);
    await h.flush();
    h.talk.down();
    h.talk.down();
    h.talk.down();
    expect(h.mic.stop).toHaveBeenCalledTimes(1);
  });
});
