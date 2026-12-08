'use client';

import type { AudioOut } from './playback';

/**
 * Playback through Web Audio: the MP3 is decoded in memory and played from
 * a buffer, so no media element and no blob: URL are needed, and the
 * Content-Security-Policy needs no media source. One AudioContext per
 * page, made on the first tap (iOS unlocks audio only inside a gesture).
 */
export function browserAudioOut(): AudioOut<AudioBuffer> | null {
  if (typeof AudioContext === 'undefined') return null;
  let context: AudioContext | null = null;
  const current = (): AudioContext => {
    context ??= new AudioContext();
    return context;
  };
  return {
    resume: () => current().resume(),
    // decodeAudioData takes the buffer over, so it gets a copy of its own.
    decode: (bytes) => current().decodeAudioData(bytes.slice().buffer),
    play: (buffer, onEnded) => {
      const source = current().createBufferSource();
      source.buffer = buffer;
      source.connect(current().destination);
      source.onended = onEnded;
      source.start();
      return {
        stop: () => {
          source.onended = null;
          try {
            source.stop();
          } catch {
            // Already stopped: nothing is playing.
          }
        },
      };
    },
  };
}
