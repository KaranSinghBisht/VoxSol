/** How often a visible page reads while Claude can ask. */
export const VISIBLE_POLL_MS = 10_000;
/** First wait after an error or a 429, then double, then stop at the cap. */
export const BACKOFF_START_MS = 20_000;
export const BACKOFF_CAP_MS = 120_000;

export interface PollState {
  readonly userId: string | null;
  readonly visible: boolean;
  readonly inFlight: boolean;
  readonly canAsk: boolean | null;
  readonly fetchedSinceSignIn: boolean;
  /** A successful read during this visible stretch. A hidden success is not one. */
  readonly fetchedSinceVisible: boolean;
  readonly failures: number;
  readonly retryAfterMs: number | null;
  /** When the last attempt settled, or when this user signed in. */
  readonly settledAt: number;
  /** The server refused this user (signed out, or a 4xx other than 429): no read until the page is shown again. */
  readonly halted: boolean;
}

export const POLL_SIGNED_OUT: PollState = {
  userId: null,
  visible: false,
  inFlight: false,
  canAsk: null,
  fetchedSinceSignIn: false,
  fetchedSinceVisible: false,
  failures: 0,
  retryAfterMs: null,
  settledAt: 0,
  halted: false,
};

export type PollEvent =
  | {
      readonly type: 'sign-in';
      readonly userId: string;
      readonly now: number;
      readonly visible: boolean;
    }
  | { readonly type: 'sign-out' }
  | { readonly type: 'show'; readonly now: number }
  | { readonly type: 'hide' }
  | { readonly type: 'start' }
  | { readonly type: 'stop' }
  | { readonly type: 'ok'; readonly now: number; readonly canAsk: boolean }
  | { readonly type: 'fail'; readonly now: number; readonly retryAfterMs: number | null }
  | { readonly type: 'halt'; readonly now: number }
  | { readonly type: 'again' };

/** The next read. A different user starts from nothing. */
export function reducePoll(state: PollState, event: PollEvent): PollState {
  switch (event.type) {
    case 'sign-in':
      return signIn(state, event);
    case 'sign-out':
      return POLL_SIGNED_OUT;
    case 'show':
      return { ...state, visible: true, fetchedSinceVisible: false, halted: false };
    case 'hide':
      return { ...state, visible: false };
    case 'start':
      return { ...state, inFlight: true };
    case 'stop':
      return { ...state, inFlight: false };
    case 'ok':
      return succeed(state, event);
    case 'fail':
      return fail(state, event);
    case 'halt':
      return { ...state, inFlight: false, halted: true, settledAt: event.now };
    case 'again':
      return {
        ...state,
        fetchedSinceVisible: false,
        failures: 0,
        retryAfterMs: null,
        halted: false,
      };
  }
}

function signIn(state: PollState, event: Extract<PollEvent, { type: 'sign-in' }>): PollState {
  if (state.userId === event.userId) return { ...state, visible: event.visible };
  return {
    ...POLL_SIGNED_OUT,
    userId: event.userId,
    visible: event.visible,
    settledAt: event.now,
  };
}

/** A failure is not a successful read: the flags that mean "already read" stay false. */
function fail(state: PollState, event: Extract<PollEvent, { type: 'fail' }>): PollState {
  return {
    ...state,
    inFlight: false,
    failures: state.failures + 1,
    retryAfterMs: event.retryAfterMs,
    settledAt: event.now,
  };
}

function succeed(state: PollState, event: Extract<PollEvent, { type: 'ok' }>): PollState {
  return {
    ...state,
    inFlight: false,
    canAsk: event.canAsk,
    fetchedSinceSignIn: true,
    fetchedSinceVisible: state.visible,
    failures: 0,
    retryAfterMs: null,
    settledAt: event.now,
  };
}

/** Our doubling, capped. A longer Retry-After is applied separately and is not capped. */
export function backoffMs(failures: number): number {
  if (failures <= 0) return 0;
  const doubled = BACKOFF_START_MS * 2 ** (failures - 1);
  return Math.min(BACKOFF_CAP_MS, doubled);
}

/**
 * Milliseconds until the next GET, or null when nothing should be scheduled.
 * Hidden pages do not keep a timer while Claude can ask: background timers
 * are throttled, and a phone that slept must read afresh when it is shown.
 * After an error the wait is the longer of our backoff and Retry-After.
 */
export function pollDelayMs(state: PollState, now: number): number | null {
  if (state.userId === null || state.inFlight || state.halted) return null;
  const base = baseDelay(state, now);
  if (base === null) return null;
  if (state.failures === 0) return base;
  return Math.max(base, penaltyLeft(state, now));
}

function baseDelay(state: PollState, now: number): number | null {
  if (state.canAsk === true) return visibleLoop(state, now);
  if (!state.fetchedSinceSignIn) return 0;
  if (state.visible && !state.fetchedSinceVisible) return 0;
  if (state.failures > 0) return 0;
  return null;
}

/** Every 10s while visible. Just shown: immediately. Hidden: not at all. */
function visibleLoop(state: PollState, now: number): number | null {
  if (!state.visible) return null;
  if (!state.fetchedSinceVisible) return 0;
  return Math.max(0, VISIBLE_POLL_MS - (now - state.settledAt));
}

function penaltyLeft(state: PollState, now: number): number {
  const penalty = Math.max(backoffMs(state.failures), state.retryAfterMs ?? 0);
  return Math.max(0, penalty - Math.max(0, now - state.settledAt));
}
