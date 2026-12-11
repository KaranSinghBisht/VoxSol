'use client';

import { useEffect, useSyncExternalStore } from 'react';

/** Whatever is speaking on this page now. At most one thing is; a set forgives an overlap. */
const speakers = new Set<symbol>();
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Says that this component is speaking, for as long as `speaking` is true and it is on screen. */
export function useReportSpeaking(speaking: boolean): void {
  useEffect(() => {
    if (!speaking) return;
    const speaker = Symbol('speaker');
    speakers.add(speaker);
    changed();
    return () => {
      speakers.delete(speaker);
      changed();
    };
  }, [speaking]);
}

/** Whether anything on this page is speaking. */
export function useSpeaking(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => speakers.size > 0,
    () => false,
  );
}
