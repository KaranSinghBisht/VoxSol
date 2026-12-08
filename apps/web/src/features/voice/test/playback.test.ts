import { describe, expect, it, vi } from 'vitest';
import { createPlayback, type AudioOut, type PlaybackState } from '../playback';
import type { VoiceOutcome } from '../voice-api';

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const MP3 = new Uint8Array([0xff, 0xfb]);

function harness() {
  const states: PlaybackState[] = [];
  const answers: ReturnType<typeof deferred<VoiceOutcome<Uint8Array>>>[] = [];
  const signals: AbortSignal[] = [];
  const handle = { stop: vi.fn() };
  let ended: () => void = () => undefined;
  const out: AudioOut<string> = {
    resume: vi.fn(() => Promise.resolve()),
    decode: vi.fn(() => Promise.resolve('buffer')),
    play: vi.fn((_buffer: string, onEnded: () => void) => {
      ended = onEnded;
      return handle;
    }),
  };
  const playback = createPlayback({
    out,
    fetchAudio: (signal) => {
      signals.push(signal);
      const answer = deferred<VoiceOutcome<Uint8Array>>();
      answers.push(answer);
      return answer.promise;
    },
    onChange: (state) => states.push(state),
  });
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  return {
    playback,
    states,
    answers,
    signals,
    handle,
    out,
    end: () => {
      ended();
    },
    flush,
  };
}

describe('playback of a spoken preview', () => {
  it('unlocks audio in the tap, then plays what the server sent', async () => {
    const h = harness();
    h.playback.start();
    expect(h.out.resume).toHaveBeenCalledTimes(1);
    expect(h.states.at(-1)).toEqual({ phase: 'loading' });
    h.answers[0]?.resolve({ kind: 'ok', value: MP3 });
    await h.flush();
    expect(h.out.decode).toHaveBeenCalledWith(MP3);
    expect(h.states.at(-1)).toEqual({ phase: 'playing' });
    h.end();
    expect(h.states.at(-1)).toEqual({ phase: 'idle' });
  });

  it('stops the sound in the same tap', async () => {
    const h = harness();
    h.playback.start();
    h.answers[0]?.resolve({ kind: 'ok', value: MP3 });
    await h.flush();
    h.playback.stop();
    expect(h.handle.stop).toHaveBeenCalledTimes(1);
    expect(h.states.at(-1)).toEqual({ phase: 'idle' });
  });

  it('drops audio still on its way after a stop, and never plays it', async () => {
    const h = harness();
    h.playback.start();
    h.playback.stop();
    expect(h.signals[0]?.aborted).toBe(true);
    h.answers[0]?.resolve({ kind: 'ok', value: MP3 });
    await h.flush();
    expect(h.out.play).not.toHaveBeenCalled();
    expect(h.states.at(-1)).toEqual({ phase: 'idle' });
  });

  it('ignores the end of an older run once a new one started', async () => {
    const h = harness();
    h.playback.start();
    h.answers[0]?.resolve({ kind: 'ok', value: MP3 });
    await h.flush();
    const endFirst = h.end;
    h.playback.start();
    endFirst();
    expect(h.states.at(-1)).toEqual({ phase: 'loading' });
  });

  it.each([
    [{ kind: 'refused', code: 'voice_daily_limit' }, 'daily_limit'],
    [{ kind: 'refused', code: 'voice_budget_spent' }, 'budget_spent'],
    [{ kind: 'refused', code: 'preview_invalid' }, 'unavailable'],
    [{ kind: 'unavailable' }, 'unavailable'],
  ] as const)('says why %o did not play', async (outcome, reason) => {
    const h = harness();
    h.playback.start();
    h.answers[0]?.resolve(outcome);
    await h.flush();
    expect(h.states.at(-1)).toEqual({ phase: 'failed', reason });
  });

  it('fails quietly when the browser cannot decode the audio', async () => {
    const h = harness();
    vi.mocked(h.out.decode).mockRejectedValueOnce(new Error('EncodingError'));
    h.playback.start();
    h.answers[0]?.resolve({ kind: 'ok', value: MP3 });
    await h.flush();
    expect(h.states.at(-1)).toEqual({ phase: 'failed', reason: 'unavailable' });
  });
});
