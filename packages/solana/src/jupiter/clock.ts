/// <reference types="node" />

/**
 * Time, passed in rather than read from globals, so tests decide what time
 * it is and when a wait ends. Every timeout, limiter wait and quote age in
 * this client goes through it.
 */
export interface Clock {
  /** Milliseconds since the Unix epoch. */
  now(): number;
  /**
   * Resolves after `ms` milliseconds, or as soon as `signal` aborts (it
   * resolves then too, so a cancelled wait never throws).
   */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

/** The real clock, for the server. */
export const systemClock: Clock = Object.freeze({
  now: () => Date.now(),
  sleep: (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve) => {
      if (signal?.aborted === true) {
        resolve();
        return;
      }
      const timer = setTimeout(resolve, Math.max(0, ms));
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    }),
});
