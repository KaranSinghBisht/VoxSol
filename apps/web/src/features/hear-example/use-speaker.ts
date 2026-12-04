'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createSpeechController,
  type SpeechController,
  type UtteranceRequest,
} from './speech-controller';
import { deviceSpeech } from './use-device-voice';

export interface Speaker {
  readonly speaking: boolean;
  /** Speaks one utterance per sentence. Call it from the tap itself: iOS speaks only after a user gesture. */
  readonly start: (sentences: readonly string[], voiceURI: string, tag: string) => void;
  readonly stop: () => void;
}

/**
 * Speaks with the browser's voice: no request of ours, no key, no cost. The
 * controller (speech-controller.ts) holds the logic; this connects it to
 * the browser, to React state, and to the page being hidden or left.
 */
export function useSpeaker(): Speaker {
  const [speaking, setSpeaking] = useState(false);
  // Made on the first tap: there is no speech engine on the server.
  const controller = useRef<SpeechController | null>(null);

  const start = useCallback((sentences: readonly string[], voiceURI: string, tag: string) => {
    const engine = deviceSpeech();
    if (engine === null) return;
    controller.current ??= createSpeechController({
      engine,
      createUtterance: browserUtterance,
      onSpeakingChange: setSpeaking,
    });
    controller.current.start(sentences, voiceURI, tag);
  }, []);

  const stop = useCallback(() => {
    controller.current?.stop();
  }, []);

  const pageVisibility = useCallback(() => {
    controller.current?.onVisibilityChange(document.hidden);
  }, []);

  useEffect(() => {
    document.addEventListener('visibilitychange', pageVisibility);
    return () => {
      document.removeEventListener('visibilitychange', pageVisibility);
      stop();
    };
  }, [pageVisibility, stop]);

  return { speaking, start, stop };
}

function browserUtterance(
  request: UtteranceRequest<SpeechSynthesisVoice>,
): SpeechSynthesisUtterance {
  const utterance = new SpeechSynthesisUtterance(request.text);
  utterance.lang = request.lang;
  utterance.voice = request.voice;
  utterance.onerror = request.onError;
  utterance.onend = request.onEnd;
  return utterance;
}
