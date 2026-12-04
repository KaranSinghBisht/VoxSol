import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createSpeechController,
  STALL_CHECK_MS,
  type SpeechEngine,
  type UtteranceRequest,
} from '../speech-controller';

interface Voice {
  readonly voiceURI: string;
}

/** A speech engine that does nothing by itself: tests fire each utterance's events. */
class FakeEngine implements SpeechEngine<UtteranceRequest<Voice>, Voice> {
  speaking = false;
  pending = false;
  spoken: UtteranceRequest<Voice>[] = [];
  cancels = 0;
  throwOnSpeak = false;
  refuseOnSpeak = false;

  getVoices(): readonly Voice[] {
    return [{ voiceURI: 'Lekha' }];
  }

  speak(utterance: UtteranceRequest<Voice>): void {
    if (this.throwOnSpeak) throw new Error('engine failure');
    this.spoken.push(utterance);
    // Chrome without a user gesture: the error arrives during the call.
    if (this.refuseOnSpeak) utterance.onError();
    else this.pending = true;
  }

  cancel(): void {
    this.cancels += 1;
    this.speaking = false;
    this.pending = false;
  }

  /** The engine plays: the first utterance starts. */
  play(): void {
    this.speaking = true;
  }
}

function setup() {
  const engine = new FakeEngine();
  const states: boolean[] = [];
  const controller = createSpeechController({
    engine,
    createUtterance: (request) => request,
    onSpeakingChange: (speaking) => states.push(speaking),
  });
  const speaking = () => states.at(-1) ?? false;
  return { engine, controller, speaking };
}

const SENTENCES = ['पहला वाक्य।', 'दूसरा वाक्य।'];

describe('createSpeechController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('speaks one utterance per sentence in the chosen voice and language', () => {
    const { engine, controller, speaking } = setup();
    controller.start(SENTENCES, 'Lekha', 'hi-IN');
    expect(engine.spoken.map((utterance) => utterance.text)).toEqual(SENTENCES);
    expect(engine.spoken.every((utterance) => utterance.lang === 'hi-IN')).toBe(true);
    expect(engine.spoken[0]?.voice).toEqual({ voiceURI: 'Lekha' });
    expect(speaking()).toBe(true);
  });

  it('ends when the last sentence ends, not the first', () => {
    const { engine, controller, speaking } = setup();
    controller.start(SENTENCES, 'Lekha', 'hi-IN');
    engine.play();
    engine.spoken[0]?.onEnd?.();
    expect(speaking()).toBe(true);
    engine.spoken[1]?.onEnd?.();
    expect(speaking()).toBe(false);
  });

  it('stops and cancels the engine on stop', () => {
    const { engine, controller, speaking } = setup();
    controller.start(SENTENCES, 'Lekha', 'hi-IN');
    controller.stop();
    expect(engine.cancels).toBe(1);
    expect(speaking()).toBe(false);
  });

  it('leaves no stall check behind once a run ends', () => {
    const { engine, controller } = setup();
    controller.start(SENTENCES, 'Lekha', 'hi-IN');
    expect(vi.getTimerCount()).toBe(1);
    controller.stop();
    expect(vi.getTimerCount()).toBe(0);

    // The page hidden, and the hook's unmount, which calls stop().
    controller.start(SENTENCES, 'Lekha', 'hi-IN');
    controller.onVisibilityChange(true);
    expect(vi.getTimerCount()).toBe(0);

    controller.start(SENTENCES, 'Lekha', 'hi-IN');
    engine.spoken.at(-1)?.onEnd?.();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('starts afresh on a second start, cancelling the first run', () => {
    const { engine, controller, speaking } = setup();
    controller.start(SENTENCES, 'Lekha', 'hi-IN');
    controller.start(SENTENCES, 'Lekha', 'hi-IN');
    expect(engine.cancels).toBe(1);
    expect(engine.spoken).toHaveLength(4);
    expect(speaking()).toBe(true);
  });

  it('ignores a late error from a cancelled run', () => {
    const { engine, controller, speaking } = setup();
    controller.start(SENTENCES, 'Lekha', 'hi-IN');
    const cancelled = engine.spoken[0];
    controller.stop();
    controller.start(SENTENCES, 'Lekha', 'hi-IN');
    cancelled?.onError();
    expect(speaking()).toBe(true);
  });

  it('stops when an utterance fails', () => {
    const { engine, controller, speaking } = setup();
    controller.start(SENTENCES, 'Lekha', 'hi-IN');
    engine.spoken[0]?.onError();
    expect(speaking()).toBe(false);
  });

  it('ends at once, without queueing the rest, when the engine refuses during speak()', () => {
    const { engine, controller, speaking } = setup();
    engine.refuseOnSpeak = true;
    controller.start(SENTENCES, 'Lekha', 'hi-IN');
    expect(engine.spoken).toHaveLength(1);
    expect(speaking()).toBe(false);
  });

  it('ends when the engine throws', () => {
    const { engine, controller, speaking } = setup();
    engine.throwOnSpeak = true;
    controller.start(SENTENCES, 'Lekha', 'hi-IN');
    expect(speaking()).toBe(false);
  });

  it('stops an engine that never starts or reports anything', () => {
    const { engine, controller, speaking } = setup();
    controller.start(SENTENCES, 'Lekha', 'hi-IN');
    engine.pending = false;
    vi.advanceTimersByTime(STALL_CHECK_MS);
    expect(speaking()).toBe(false);
  });

  it('keeps speaking past the stall check while the engine plays', () => {
    const { engine, controller, speaking } = setup();
    controller.start(SENTENCES, 'Lekha', 'hi-IN');
    engine.play();
    vi.advanceTimersByTime(STALL_CHECK_MS);
    expect(speaking()).toBe(true);
  });

  it('does not let an old stall check end a newer run', () => {
    const { engine, controller, speaking } = setup();
    controller.start(SENTENCES, 'Lekha', 'hi-IN'); // its check would run at 2,000 ms
    vi.advanceTimersByTime(STALL_CHECK_MS / 2);
    controller.start(SENTENCES, 'Lekha', 'hi-IN'); // its check runs at 3,000 ms
    // Idle when the first run's check would run: only the run guard keeps this run going.
    engine.speaking = false;
    engine.pending = false;
    vi.advanceTimersByTime(STALL_CHECK_MS / 2);
    expect(speaking()).toBe(true);
    // Queued again by the time this run's own check runs, so it keeps going.
    engine.pending = true;
    vi.advanceTimersByTime(STALL_CHECK_MS / 2);
    expect(speaking()).toBe(true);
  });

  it('stops when the page is hidden, not when it shows again', () => {
    const { controller, speaking } = setup();
    controller.start(SENTENCES, 'Lekha', 'hi-IN');
    controller.onVisibilityChange(false);
    expect(speaking()).toBe(true);
    controller.onVisibilityChange(true);
    expect(speaking()).toBe(false);
  });
});
