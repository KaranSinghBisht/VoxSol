import { stillWaiting, type TimedRow } from './countdown';
import type { InboxBody, InboxRequestBody } from './inbox-schema';

/** One ask as the card holds it, timed from the answer that carried it. */
export interface LiveRequest {
  readonly request: InboxRequestBody;
  readonly receivedAt: number;
  readonly declineError: boolean;
}

export interface InboxState {
  readonly userId: string | null;
  readonly paused: InboxBody['paused'];
  readonly canAsk: boolean | null;
  readonly known: boolean;
  readonly stale: boolean;
  readonly rows: readonly LiveRequest[];
  readonly declining: readonly string[];
  readonly heldBack: readonly LiveRequest[];
  /** Asks answered from this page. None of them waits again. */
  readonly answered: readonly string[];
}

export const EMPTY_INBOX: InboxState = {
  userId: null,
  paused: null,
  canAsk: null,
  known: false,
  stale: false,
  rows: [],
  declining: [],
  heldBack: [],
  answered: [],
};

export type DeclineResult = 'declined' | 'gone' | 'failed';

export type InboxEvent =
  | { readonly type: 'sign-in'; readonly userId: string }
  | { readonly type: 'sign-out' }
  | { readonly type: 'stale' }
  | { readonly type: 'answer'; readonly body: InboxBody; readonly now: number }
  | { readonly type: 'answered'; readonly id: string }
  | { readonly type: 'decline-start'; readonly id: string }
  | { readonly type: 'decline-end'; readonly id: string; readonly result: DeclineResult };

/** Signing out, or a different user, drops every row. A late failure cannot put one back. */
export function reduceInbox(state: InboxState, event: InboxEvent): InboxState {
  switch (event.type) {
    case 'sign-in':
      return state.userId === event.userId ? state : { ...EMPTY_INBOX, userId: event.userId };
    case 'sign-out':
      return EMPTY_INBOX;
    case 'stale':
      return { ...state, stale: true };
    case 'answer':
      return state.userId === null ? state : applyAnswer(state, event.body, event.now);
    case 'answered':
      return dropAnswered(state, event.id);
    case 'decline-start':
      return startDecline(state, event.id);
    case 'decline-end':
      return endDecline(state, event.id, event.result);
  }
}

function applyAnswer(state: InboxState, body: InboxBody, now: number): InboxState {
  const rows = newest(body.requests)
    .filter(({ id }) => !state.declining.includes(id) && !state.answered.includes(id))
    .map((request) => ({ request, receivedAt: now, declineError: false }));
  return {
    ...state,
    paused: body.paused,
    canAsk: body.canAsk,
    known: true,
    stale: false,
    rows,
  };
}

/** It leaves now, and a read that was already on its way cannot put it back. */
function dropAnswered(state: InboxState, id: string): InboxState {
  const rows = state.rows.filter((each) => each.request.id !== id);
  return { ...state, rows, answered: [...state.answered, id] };
}

function startDecline(state: InboxState, id: string): InboxState {
  const row = state.rows.find((each) => each.request.id === id);
  if (row === undefined || state.declining.includes(id)) return state;
  return {
    ...state,
    rows: state.rows.filter((each) => each.request.id !== id),
    declining: [...state.declining, id],
    heldBack: [...state.heldBack, row],
  };
}

function endDecline(state: InboxState, id: string, result: DeclineResult): InboxState {
  const declining = state.declining.filter((each) => each !== id);
  const held = state.heldBack.find((each) => each.request.id === id);
  const heldBack = state.heldBack.filter((each) => each.request.id !== id);
  const base = { ...state, declining, heldBack };
  if (result !== 'failed' || state.userId === null || held === undefined) return base;
  const restored = { ...held, declineError: true };
  return { ...base, rows: newestLive([...state.rows, restored]) };
}

function newest(requests: readonly InboxRequestBody[]): InboxRequestBody[] {
  return [...requests].sort(byNewest);
}

function newestLive(rows: readonly LiveRequest[]): LiveRequest[] {
  return [...rows].sort((a, b) => byNewest(a.request, b.request));
}

function byNewest(a: InboxRequestBody, b: InboxRequestBody): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? 1 : -1;
}

function timed(row: LiveRequest): TimedRow {
  return { secondsLeft: row.request.secondsLeft, receivedAt: row.receivedAt };
}

/**
 * Rows the card may show. Hidden after the page was asleep until a fresh
 * answer arrives, gone at zero without another poll, and hidden while the
 * operator's pause is on so Review is not offered for an ask that is still
 * waiting.
 */
export function shownRows(state: InboxState, now: number): readonly LiveRequest[] {
  if (state.userId === null || state.stale || state.paused === 'app') return [];
  return state.rows.filter(
    (row) => stillWaiting(timed(row), now) && !state.declining.includes(row.request.id),
  );
}

/**
 * The home card: a pending ask, or the user's own pause while an app that may
 * ask is connected. The app's own pause does not add a card. A stale page
 * shows no ask.
 */
export function inboxCardShows(state: InboxState, now: number): boolean {
  if (!state.known || state.userId === null) return false;
  if (state.paused === 'user') return state.canAsk === true;
  if (state.stale) return false;
  return shownRows(state, now).length > 0;
}
