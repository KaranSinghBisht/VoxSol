import type { ApiOutcome } from '@/features/auth/api-outcome';
import type { SigningFailure } from '@/features/signing/signing-failure';
import type { Signed } from '@/features/signing/sign-steps';
import type { SendChoice } from './approval';
import type { PlanRequest } from './contract';
import { prepareFromPlan, prepareFromReissue, type Prepared } from './prepare-send';
import { samePreview, type SendPreview } from './preview';
import type { SendAnswer } from './send-api';
import type { Flow } from './send-flow';
import { IDLE, type PreparedSend, type SendState } from './send-state';
import { checkAgain, submitSigned } from './send-submit';

type Answer<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly state: SendState };

/** A route's answer, or the state to show instead: every failure before signing sends nothing. */
function valueOf<T>(outcome: ApiOutcome<SendAnswer<T>>): Answer<T> {
  if (outcome.kind === 'signed-out') {
    return { ok: false, state: { phase: 'refused', refusal: { kind: 'signed_out' } } };
  }
  if (outcome.kind === 'unavailable') {
    const refusal = { kind: 'unreachable', rateLimited: outcome.rateLimited } as const;
    return { ok: false, state: { phase: 'refused', refusal } };
  }
  const answer = outcome.value;
  if (answer.kind === 'ok') return { ok: true, value: answer.value };
  if (answer.kind === 'not_available') return { ok: false, state: { phase: 'not_available' } };
  return {
    ok: false,
    state: { phase: 'refused', refusal: { kind: 'server', error: answer.error } },
  };
}

/** Calls off a proposal on the server, best effort: it frees one of the three pending places. */
function drop(flow: Flow, proposalId: string): void {
  void flow.deps.api.cancel(proposalId);
}

function planRequest(choice: SendChoice, flow: Flow): PlanRequest {
  return {
    intent: {
      type: 'send',
      contact: choice.contact.name,
      token: choice.token,
      amount: choice.amount,
    },
    wallet: flow.deps.wallet,
    bookChange: flow.deps.bookChange,
    language: flow.deps.language,
  };
}

/** The approval sheet, until the transaction is old enough to replace. */
function offer(
  flow: Flow,
  token: number,
  send: PreparedSend,
  changed: boolean,
  problem: SigningFailure | null,
): void {
  flow.set(token, { phase: 'ready', send, changed, problem });
  flow.later(token, Math.max(0, send.freshUntil - flow.deps.now()), () => {
    void refreshSend(flow, send);
  });
}

/** A checked send goes to the sheet; a refusal stops it and calls off the proposal. */
function settle(
  flow: Flow,
  token: number,
  prepared: Prepared,
  proposalId: string,
  shown: SendPreview | null,
): void {
  if (!flow.isCurrent(token) || !prepared.ok) drop(flow, proposalId);
  if (!prepared.ok) {
    flow.set(token, { phase: 'refused', refusal: prepared.refusal });
    return;
  }
  const changed = shown !== null && !samePreview(shown, prepared.send.preview);
  if (flow.isCurrent(token)) offer(flow, token, prepared.send, changed, null);
}

/** Plans the send on the server, then checks it here and offers it for approval. */
export async function startSend(flow: Flow, choice: SendChoice): Promise<void> {
  const token = flow.step();
  flow.set(token, { phase: 'planning', choice });
  const answer = valueOf(await flow.deps.api.plan(planRequest(choice, flow)));
  if (!flow.isCurrent(token)) {
    // Cancelled while the server planned: call off what it made.
    if (answer.ok) drop(flow, answer.value.proposalId);
    return;
  }
  if (!answer.ok) {
    flow.set(token, answer.state);
    return;
  }
  const { proposalId } = answer.value;
  flow.set(token, { phase: 'checking', choice, proposalId });
  settle(flow, token, await prepareFromPlan(choice, answer.value, flow.deps), proposalId, null);
}

/**
 * A fresh transaction for the same proposal, checked again from scratch.
 * The sheet comes back with `changed` when its preview would show or say
 * anything different, so the user reads it again before approving.
 */
export async function refreshSend(flow: Flow, send: PreparedSend): Promise<void> {
  const token = flow.step();
  if (flow.deps.now() >= send.expiresAt) {
    const refusal = { kind: 'server', error: { error: 'expired' } } as const;
    flow.set(token, { phase: 'refused', refusal });
    return;
  }
  flow.set(token, { phase: 'refreshing', send });
  const answer = valueOf(await flow.deps.api.reissue(send.proposalId));
  if (!flow.isCurrent(token)) return;
  if (!answer.ok) {
    drop(flow, send.proposalId);
    flow.set(token, answer.state);
    return;
  }
  const prepared = await prepareFromReissue(send, answer.value, flow.deps);
  settle(flow, token, prepared, send.proposalId, send.preview);
}

const refresh = (flow: Flow, send: PreparedSend) => {
  void refreshSend(flow, send);
};

/** Failures a second tap can cure: the sheet stays, with the reason. */
const TRY_AGAIN: ReadonlySet<SigningFailure> = new Set([
  'cancelled',
  'mfa_failed',
  'timed_out',
  'wallet_unavailable',
]);

function afterSigning(flow: Flow, token: number, send: PreparedSend, signed: Signed<string>): void {
  if (!flow.isCurrent(token)) return;
  if (signed.ok) {
    submitSigned(flow, token, send, signed.value, refresh);
    return;
  }
  if (!TRY_AGAIN.has(signed.failure)) {
    drop(flow, send.proposalId);
    flow.set(token, { phase: 'refused', refusal: { kind: 'signing', failure: signed.failure } });
    return;
  }
  if (flow.deps.now() >= send.freshUntil) refresh(flow, send);
  else offer(flow, token, send, false, signed.failure);
}

/**
 * Approve: signs the checked transaction with the passkey. It must run
 * straight from the tap: `sign` is called before anything is awaited,
 * so the passkey prompt opens inside the tap. A transaction already too old
 * is replaced first instead, and the user taps again on the fresh one.
 */
export function approveSend(
  flow: Flow,
  sign: (checked: PreparedSend['checked']) => Promise<Signed<string>>,
): void {
  const state = flow.state();
  if (state.phase !== 'ready') return;
  const { send } = state;
  if (flow.deps.now() >= send.freshUntil) {
    refresh(flow, send);
    return;
  }
  const token = flow.step();
  flow.set(token, { phase: 'signing', send });
  void sign(send.checked).then((signed) => {
    afterSigning(flow, token, send, signed);
  });
}

/** Cancel: before signing only. The proposal is called off on the server too. */
export function cancelSend(flow: Flow): void {
  const state = flow.state();
  const proposalId =
    state.phase === 'checking'
      ? state.proposalId
      : state.phase === 'ready' || state.phase === 'refreshing'
        ? state.send.proposalId
        : null;
  if (proposalId === null && state.phase !== 'planning') return;
  const token = flow.step();
  if (proposalId !== null) drop(flow, proposalId);
  flow.set(token, { phase: 'cancelled' });
}

/** The phases from which the form can start a send. */
const STARTABLE: ReadonlySet<SendState['phase']> = new Set([
  'idle',
  'refused',
  'cancelled',
  'not_available',
]);

export function canStart(state: SendState): boolean {
  return STARTABLE.has(state.phase);
}

/** Back to the form once a send has ended. */
export function resetSend(flow: Flow): void {
  const { phase } = flow.state();
  if (canStart(flow.state()) || phase === 'sent' || phase === 'failed') flow.set(flow.step(), IDLE);
}

export { checkAgain, refresh };
