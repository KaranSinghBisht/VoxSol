/** A row and the monotonic time at which its `secondsLeft` was received. */
export interface TimedRow {
  readonly secondsLeft: number;
  readonly receivedAt: number;
}

/**
 * Seconds still left, counted from receipt. `now` is a clock that cannot
 * jump (`performance.now()`), never `Date.now()` against `expiresAt`: a
 * phone's wall clock can be minutes out, and a backward step adds no time.
 */
export function secondsRemaining(row: TimedRow, now: number): number {
  const elapsed = Math.max(0, Math.floor((now - row.receivedAt) / 1000));
  return Math.max(0, row.secondsLeft - elapsed);
}

/** False at zero: the row leaves without waiting for the next poll. */
export function stillWaiting(row: TimedRow, now: number): boolean {
  return secondsRemaining(row, now) > 0;
}

export type WaitPhrase =
  | { readonly key: 'waitsMinutes'; readonly count: number }
  | { readonly key: 'waitsMinute' }
  | { readonly key: 'waitsSoon' };

/** Whole minutes, floored. Under a minute is its own sentence. */
export function waitPhrase(seconds: number): WaitPhrase {
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 2) return { key: 'waitsMinutes', count: minutes };
  if (minutes === 1) return { key: 'waitsMinute' };
  return { key: 'waitsSoon' };
}
