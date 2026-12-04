'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { deviceSpeech } from './use-device-voice';

export interface Speaker {
  readonly speaking: boolean;
  /** Speaks one utterance per sentence. Call it from the tap itself: iOS speaks only after a user gesture. */
  readonly start: (sentences: readonly string[], voiceURI: string, tag: string) => void;
  readonly stop: () => void;
}

/**
 * Speaks with the browser's own voice: no request of ours, no key, no cost.
 * Starting cancels any speech in progress, and so do hiding the page and
 * leaving it. Each start or stop begins a new run, and events from an older
 * run are ignored: cancelling makes queued utterances report an error a
 * moment later, which must not end the run that follows.
 */
export function useSpeaker(): Speaker {
  const [speaking, setSpeaking] = useState(false);
  const run = useRef(0);
  // Chrome can drop an utterance's end event when nothing holds the utterance.
  const queued = useRef<readonly SpeechSynthesisUtterance[]>([]);

  const stop = useCallback(() => {
    run.current += 1;
    const speech = deviceSpeech();
    // Speech in progress ends here, so a new run never overlaps an old one.
    if (speech && (queued.current.length > 0 || speech.speaking || speech.pending)) {
      speech.cancel();
    }
    queued.current = [];
    setSpeaking(false);
  }, []);

  const start = useCallback(
    (sentences: readonly string[], voiceURI: string, tag: string) => {
      const speech = deviceSpeech();
      if (speech === null) return;
      stop();
      const current = run.current;
      const voice = speech.getVoices().find((candidate) => candidate.voiceURI === voiceURI);
      const queue = utterances(sentences, voice ?? null, tag, () => {
        if (run.current === current) stop();
      });
      queued.current = queue;
      // Before speak(): a refused utterance (no user gesture) can report its
      // error during the call, and the stop that follows must win.
      setSpeaking(true);
      for (const utterance of queue) {
        if (run.current !== current) break;
        speech.speak(utterance);
      }
    },
    [stop],
  );

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) stop();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
    };
  }, [stop]);

  return { speaking, start, stop };
}

/** One utterance per sentence. `onDone` runs after the last one ends, or when any fails or is cancelled. */
function utterances(
  sentences: readonly string[],
  voice: SpeechSynthesisVoice | null,
  tag: string,
  onDone: () => void,
): SpeechSynthesisUtterance[] {
  return sentences.map((sentence, index) => {
    const utterance = new SpeechSynthesisUtterance(sentence);
    utterance.lang = tag;
    utterance.voice = voice;
    utterance.onerror = onDone;
    if (index === sentences.length - 1) utterance.onend = onDone;
    return utterance;
  });
}
