'use client';

import { getAccessToken } from '@privy-io/react-auth';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { browserAudioOut } from './browser-audio-out';
import { openBrowserMicrophone } from './browser-microphone';
import type { VoiceLanguage } from './contract';
import { createPlayback, type Playback, type PlaybackState } from './playback';
import { createPushToTalk, type PushToTalk, type TalkState } from './push-to-talk';
import { speakPreview, transcribeRecording } from './voice-api';
import type { WirePreview } from './wire-preview';

const API = { getToken: getAccessToken };

/** Calls `stop` when the page is hidden or the component goes: nothing listens or plays unseen. */
function useStopWhenHidden(stop: () => void): void {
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
}

/** The latest value, for callbacks that run after a render (a tap, an answer), never during one. */
function useLatest<T>(value: T) {
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);
  return latest;
}

function realTimer(task: () => void, ms: number): () => void {
  const timer = setTimeout(task, ms);
  return () => {
    clearTimeout(timer);
  };
}

export interface Talk extends PushToTalk {
  readonly state: TalkState;
}

/**
 * Push-to-talk in this browser: its microphone, the transcribe route, and
 * the real clock. The controller is made on the first press, inside the
 * gesture, as iOS needs for audio.
 */
export function usePushToTalk(language: VoiceLanguage): Talk {
  const [state, setState] = useState<TalkState>({ phase: 'idle' });
  const languageNow = useLatest(language);
  const controller = useRef<PushToTalk | null>(null);
  const down = useCallback(() => {
    controller.current ??= createPushToTalk({
      openMicrophone: openBrowserMicrophone,
      send: (wav, signal) => transcribeRecording(wav, languageNow.current, signal, API),
      now: () => Date.now(),
      schedule: realTimer,
      onChange: setState,
    });
    controller.current.down();
  }, [languageNow]);
  const up = useCallback(() => {
    controller.current?.up();
  }, []);
  const cancel = useCallback(() => {
    controller.current?.cancel();
  }, []);
  useStopWhenHidden(cancel);
  return { state, down, up, cancel };
}

export interface VoicePlayback {
  readonly state: PlaybackState;
  /** Null when this browser has no Web Audio: then there is no "Hear it" in the AI voice. */
  readonly start: (() => void) | null;
  readonly stop: () => void;
}

function subscribeToNothing(): () => void {
  return () => undefined;
}

function hasWebAudio(): boolean {
  return typeof AudioContext !== 'undefined';
}

/** A spoken preview in VoxSol's AI voice, for `preview`. Its controller is made on the first tap. */
export function useVoicePlayback(preview: WirePreview, language: VoiceLanguage): VoicePlayback {
  const [state, setState] = useState<PlaybackState>({ phase: 'idle' });
  const canPlay = useSyncExternalStore(subscribeToNothing, hasWebAudio, () => false);
  const request = useLatest({ preview, language });
  const controller = useRef<Playback | null>(null);
  const start = useCallback(() => {
    const out = browserAudioOut();
    if (out === null) return;
    controller.current ??= createPlayback({
      out,
      fetchAudio: (signal) =>
        speakPreview(request.current.preview, request.current.language, signal, API),
      onChange: setState,
    });
    controller.current.start();
  }, [request]);
  const stop = useCallback(() => {
    controller.current?.stop();
  }, []);
  useStopWhenHidden(stop);
  return { state, start: canPlay ? start : null, stop };
}
