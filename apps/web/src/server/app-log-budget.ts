import 'server-only';

/**
 * How many log lines one server instance writes to the database per
 * minute. Every write shares the instance's pool of 3 connections with
 * requests, so a burst of errors (an upstream outage, a flood of bad
 * requests) must not crowd them out. The console still gets every line.
 */
export const APP_LOG_LINES_PER_MINUTE = 60;
const WINDOW_MS = 60_000;

export interface BudgetAnswer {
  /** Whether this line may be written. */
  readonly keep: boolean;
  /** Lines dropped in the window that just ended, to report once; 0 otherwise. */
  readonly droppedBefore: number;
}

/**
 * A fixed one-minute window per instance. The first line of a new window
 * learns how many were dropped in the last one, so the drop is reported
 * exactly once.
 */
export function createLogBudget(limit = APP_LOG_LINES_PER_MINUTE, windowMs = WINDOW_MS) {
  let windowStart = Number.NEGATIVE_INFINITY;
  let used = 0;
  let dropped = 0;
  return (now: number): BudgetAnswer => {
    let droppedBefore = 0;
    // A clock that stepped back starts a new window rather than stalling the old one.
    if (now < windowStart || now - windowStart >= windowMs) {
      droppedBefore = dropped;
      windowStart = now;
      used = 0;
      dropped = 0;
    }
    if (used < limit) {
      used += 1;
      return { keep: true, droppedBefore };
    }
    dropped += 1;
    return { keep: false, droppedBefore };
  };
}
