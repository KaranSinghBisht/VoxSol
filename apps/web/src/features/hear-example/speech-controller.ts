/**
 * After this long, a run the engine reports neither speaking nor pending
 * has been dropped: the engine silently discarded its queue without an end
 * or error event. It cannot catch an engine that claims to be speaking over
 * silence (Safari may report `speaking` for a voice that isn't downloaded);
 * there, tapping "Stop" still recovers.
 */
export const STALL_CHECK_MS = 2000;

/** The part of `window.speechSynthesis` the controller uses, so tests can pass a fake. */
export interface SpeechEngine<U, V> {
  readonly speaking: boolean;
  readonly pending: boolean;
  getVoices(): readonly V[];
  speak(utterance: U): void;
  cancel(): void;
}

/** What one utterance says and how it reports back. */
export interface UtteranceRequest<V> {
  readonly text: string;
  readonly lang: string;
  readonly voice: V | null;
  /** Only the last sentence's utterance reports its end. */
  readonly onEnd: (() => void) | null;
  readonly onError: () => void;
}

export interface SpeechControllerOptions<U, V> {
  readonly engine: SpeechEngine<U, V>;
  readonly createUtterance: (request: UtteranceRequest<V>) => U;
  readonly onSpeakingChange: (speaking: boolean) => void;
}

export interface SpeechController {
  /** Speaks one utterance per sentence. Call it from the tap itself: iOS speaks only after a user gesture. */
  start(sentences: readonly string[], voiceURI: string, lang: string): void;
  stop(): void;
  onVisibilityChange(hidden: boolean): void;
}

/**
 * Speaking state over a browser's speech engine. Starting cancels any speech
 * in progress, and so do stopping and a hidden page. Each start or stop
 * begins a new run, and events from an older run are ignored: cancelling
 * makes queued utterances report an error a moment later, which must not
 * end the run that follows. A run stops if the engine throws, or if after
 * STALL_CHECK_MS the engine has dropped it (neither speaking nor pending),
 * so "Stop" doesn't stay over a queue that no longer exists.
 */
export function createSpeechController<U, V extends { readonly voiceURI: string }>(
  options: SpeechControllerOptions<U, V>,
): SpeechController {
  const { engine, createUtterance, onSpeakingChange } = options;
  let run = 0;
  // Held until the run ends: Chrome can drop the end event of an utterance nothing holds.
  let queued: readonly U[] = [];
  let stallTimer: ReturnType<typeof setTimeout> | undefined;

  const stop = () => {
    run += 1;
    clearTimeout(stallTimer);
    stallTimer = undefined;
    if (queued.length > 0 || engine.speaking || engine.pending) engine.cancel();
    queued = [];
    onSpeakingChange(false);
  };

  const start = (sentences: readonly string[], voiceURI: string, lang: string) => {
    stop();
    const current = run;
    const finish = () => {
      if (run === current) stop();
    };
    const voice = engine.getVoices().find((candidate) => candidate.voiceURI === voiceURI) ?? null;
    const queue = sentences.map((text, index) =>
      createUtterance({
        text,
        lang,
        voice,
        onEnd: index === sentences.length - 1 ? finish : null,
        onError: finish,
      }),
    );
    queued = queue;
    // Before speak(): a refused utterance can report its error during the call.
    onSpeakingChange(true);
    speakAll(engine, queue, () => run === current, finish);
    if (run !== current) return;
    stallTimer = setTimeout(() => {
      if (!engine.speaking && !engine.pending) finish();
    }, STALL_CHECK_MS);
  };

  return {
    start,
    stop,
    onVisibilityChange: (hidden) => {
      if (hidden) stop();
    },
  };
}

/** Queues the utterances while the run lasts. An engine that throws ends the run, back to "Hear it". */
function speakAll<U>(
  engine: SpeechEngine<U, unknown>,
  queue: readonly U[],
  stillCurrent: () => boolean,
  onFailure: () => void,
): void {
  try {
    for (const utterance of queue) {
      if (!stillCurrent()) return;
      engine.speak(utterance);
    }
  } catch {
    onFailure();
  }
}
