import type { ClaimHold } from '@/features/allowance/claim-hold';
import type { Settlement } from './review-link';

/**
 * Phases that mean the plan was answered and the server linked the ask.
 * Cancelled is not one of them: cancelling while the plan is still in flight
 * has not been answered yet. Reaching `checking` or `ready` already spent the id,
 * so a later cancel stays spent.
 */
const LINKED = new Set([
  'checking',
  'ready',
  'refreshing',
  'signing',
  'confirming',
  'sent',
  'swapped',
  'failed',
  'unconfirmed',
]);

/**
 * What an armed plan (one started with a request id) became.
 * Null while it has not settled. `retry` keeps the id. `gone` forgets it
 * and does not start another plan.
 */
export function settlementOf(phase: string, serverError: string | null): Settlement | null {
  if (phase === 'planning' || phase === 'idle' || phase === 'waiting' || phase === 'cancelled')
    return null;
  if (phase === 'not_available') return 'retry';
  if (phase === 'refused') return refusalOf(serverError);
  if (LINKED.has(phase)) return 'linked';
  return null;
}

function refusalOf(serverError: string | null): Settlement {
  if (serverError === 'request_paused') return 'retry';
  if (serverError === 'request_answered') return 'answered';
  if (serverError === 'request_expired') return 'expired';
  if (serverError === 'request_gone' || serverError === 'request_mismatch') return 'gone';
  return 'retry';
}

/**
 * What the AI allowance's claim on an ask means for it. Refused, or no answer,
 * says nothing certain about the ask itself: the inbox is read again for that.
 */
export function claimSettlement(hold: ClaimHold): Settlement {
  return hold === 'claimed' || hold === 'already' ? 'linked' : 'retry';
}

/** The server code on a refusal, if this phase is one. Other phases have none. */
export function serverErrorCode(state: {
  readonly phase: string;
  readonly refusal?: { readonly kind: string; readonly error?: { readonly error: string } };
}): string | null {
  if (state.phase !== 'refused' || state.refusal?.kind !== 'server') return null;
  return state.refusal.error?.error ?? null;
}

export interface SettlementWatch {
  readonly armed: boolean;
  readonly seenPlanning: boolean;
  readonly reported: boolean;
}

export const WATCH_IDLE: SettlementWatch = { armed: false, seenPlanning: false, reported: false };

/**
 * Reports a settlement only after this tap has entered planning.
 * A refusal already on the screen is not the answer to the ask just opened.
 * Once reported, the same phase does not report again. A new planning resets that.
 */
export function watchSettlement(
  watch: SettlementWatch,
  phase: string,
  serverError: string | null,
): { readonly watch: SettlementWatch; readonly settlement: Settlement | null } {
  if (!watch.armed) return { watch: WATCH_IDLE, settlement: null };
  if (phase === 'planning')
    return { watch: { ...watch, seenPlanning: true, reported: false }, settlement: null };
  if (!watch.seenPlanning || watch.reported) return { watch, settlement: null };
  const settlement = settlementOf(phase, serverError);
  if (settlement === null) return { watch, settlement: null };
  return { watch: { ...watch, reported: true }, settlement };
}
