'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { pickVoice } from './speech';

/**
 * Chrome lists its voices a moment after the page loads and says so with
 * `voiceschanged`. A browser still listing none after this long most likely
 * has none, so the card says so rather than holding an empty space. If
 * voices do arrive later (a slow remote list), the button replaces that
 * line: deliberate, because the line is a plain muted statement, not an
 * error, and the late button is still the better outcome.
 */
const VOICE_WAIT_MS = 3000;

/** Whether this device can speak the example: not known yet, no, or yes with this voice. */
export type DeviceVoice =
  | { readonly status: 'checking' | 'none' }
  | { readonly status: 'ready'; readonly voiceURI: string };

/**
 * What the browser offers, as a string, so React can compare snapshots:
 * the chosen voice's URI after "voice:", or why there is none.
 */
type VoiceSnapshot = 'server' | 'unsupported' | 'listing' | 'none' | `voice:${string}`;

/** The browser's speech synthesis, or null where there is none (or on the server). */
export function deviceSpeech(): SpeechSynthesis | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  return typeof SpeechSynthesisUtterance === 'function' ? window.speechSynthesis : null;
}

/** The device's voice for `tag` (such as hi-IN), following voices that load late. */
export function useDeviceVoice(tag: string): DeviceVoice {
  const snapshot = useSyncExternalStore(
    subscribeToVoices,
    () => readVoices(tag),
    (): VoiceSnapshot => 'server',
  );
  const waited = useWaited(VOICE_WAIT_MS);

  if (snapshot === 'server') return { status: 'checking' };
  if (snapshot === 'listing') return { status: waited ? 'none' : 'checking' };
  if (snapshot === 'unsupported' || snapshot === 'none') return { status: 'none' };
  return { status: 'ready', voiceURI: snapshot.slice('voice:'.length) };
}

function subscribeToVoices(onChange: () => void): () => void {
  const speech = deviceSpeech();
  speech?.addEventListener('voiceschanged', onChange);
  return () => {
    speech?.removeEventListener('voiceschanged', onChange);
  };
}

function readVoices(tag: string): VoiceSnapshot {
  const speech = deviceSpeech();
  if (speech === null) return 'unsupported';
  const voices = speech.getVoices();
  if (voices.length === 0) return 'listing';
  const voice = pickVoice(voices, tag);
  return voice === null ? 'none' : `voice:${voice.voiceURI}`;
}

/** False until `ms` after the first render, then true. */
function useWaited(ms: number): boolean {
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setWaited(true);
    }, ms);
    return () => {
      clearTimeout(timer);
    };
  }, [ms]);
  return waited;
}
