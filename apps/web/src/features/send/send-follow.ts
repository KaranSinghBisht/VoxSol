import { getBase64Encoder, getSignatureFromTransaction, getTransactionDecoder } from '@solana/kit';
import type { Flow } from './send-flow';
import {
  chainVerdict,
  neverClaimed,
  stepOfStatus,
  stepOfSubmit,
  type FollowStep,
} from './send-follow-view';
import {
  MAX_POLLS,
  MAX_RESUBMITS,
  POLL_INTERVAL_MS,
  type Following,
  type PreparedSend,
} from './send-state';

/** Asks for a fresh copy and a new tap (send-steps.ts). */
export type Refresh = (flow: Flow, send: PreparedSend) => void;

interface Watch {
  readonly flow: Flow;
  readonly token: number;
  readonly send: PreparedSend;
  readonly refresh: Refresh;
}

/** The wallet's signature, read from the signed bytes in this browser. */
function signatureOf(signedWire: string): string {
  const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(signedWire));
  return getSignatureFromTransaction(transaction);
}

/** Lets the server settle its records; its answer decides nothing here. */
function nudgeServer(at: Watch): void {
  void at.flow.deps.api.status(at.send.proposalId);
}

/** Shows the send as still confirming, and reads again after a moment, until MAX_POLLS. */
function watch(at: Watch, step: FollowStep, polls: number): void {
  const slow = polls >= MAX_POLLS;
  at.flow.set(at.token, {
    phase: 'confirming',
    send: at.send,
    view: step.view,
    slow,
    follow: step.follow,
  });
  if (slow) return;
  at.flow.later(at.token, POLL_INTERVAL_MS, () => {
    void tick(at, step, polls + 1);
  });
}

/**
 * The server never got the signed transaction: post it again, up to
 * MAX_RESUBMITS times; after that, cancel the proposal as a fence, so an
 * honest server can never send it. Either way the chain still decides.
 */
async function resubmitOrFence(at: Watch, step: FollowStep): Promise<FollowStep> {
  const { follow } = step;
  if (follow.then === 'refresh' || follow.fenced) return step;
  const { api } = at.flow.deps;
  if (follow.resubmits < MAX_RESUBMITS) {
    const next = { ...follow, resubmits: follow.resubmits + 1 };
    return stepOfSubmit(await api.submit(at.send.proposalId, follow.signedWire), next);
  }
  const answer = await api.cancel(at.send.proposalId);
  const fenced =
    answer.kind === 'ok' && answer.value.kind === 'ok' && answer.value.value.status === 'cancelled';
  return { view: 'unknown', follow: { ...follow, fenced, then: 'fail' } };
}

/** What the server says now, for the words on screen and to post again if it never got it. */
async function askServer(at: Watch, step: FollowStep): Promise<FollowStep> {
  const outcome = await at.flow.deps.api.status(at.send.proposalId);
  if (outcome.kind !== 'ok' || outcome.value.kind !== 'ok') return step;
  const status = outcome.value.value;
  const next = stepOfStatus(status, step.follow);
  return neverClaimed(status) ? resubmitOrFence(at, next) : next;
}

/** The chain shows it can never land: a fresh copy for a new tap, or a failure with nothing sent. */
function afterNever(at: Watch, step: FollowStep): void {
  if (step.follow.then === 'refresh' && at.flow.deps.now() < at.send.expiresAt) {
    at.refresh(at.flow, at.send);
    return;
  }
  at.flow.set(at.token, { phase: 'failed', send: at.send, failure: 'expired_unlanded' });
}

/**
 * One reading. This browser's own RPC decides: finalized without error is
 * sent; finalized with an error is failed with only the fee paid; not found
 * past the life bound is failed with nothing sent (or, after the server's
 * `blockhash_expired`, a fresh copy). Until then it is still confirming,
 * whatever the server says.
 */
async function tick(at: Watch, step: FollowStep, polls: number): Promise<void> {
  const { flow, token, send } = at;
  const verdict = await chainVerdict(flow.deps.chain, step.follow.signature, send.lifeBound);
  if (!flow.isCurrent(token)) return;
  if (verdict === 'final') {
    flow.set(token, { phase: 'sent', send, signature: step.follow.signature });
    flow.deps.onFinalized();
    nudgeServer(at);
    return;
  }
  if (verdict === 'landed_failed') {
    flow.set(token, { phase: 'failed', send, failure: 'transaction_failed' });
    nudgeServer(at);
    return;
  }
  if (verdict === 'never') {
    nudgeServer(at);
    afterNever(at, step);
    return;
  }
  const next = await askServer(at, step);
  if (flow.isCurrent(token)) watch(at, next, polls);
}

/** Posts the signed transaction and follows it until this browser's own RPC decides. */
export function submitSigned(
  flow: Flow,
  token: number,
  send: PreparedSend,
  signedWire: string,
  refresh: Refresh,
): void {
  const follow: Following = {
    signedWire,
    signature: signatureOf(signedWire),
    resubmits: 0,
    fenced: false,
    then: 'fail',
  };
  const at = { flow, token, send, refresh };
  flow.set(token, { phase: 'submitting', send, follow });
  void flow.deps.api.submit(send.proposalId, signedWire).then((outcome) => {
    if (flow.isCurrent(token)) watch(at, stepOfSubmit(outcome, follow), 0);
  });
}

/** "Check again" after reading stopped: reads at once, then as before. */
export function checkAgain(flow: Flow, refresh: Refresh): void {
  const state = flow.state();
  if (state.phase !== 'confirming' || !state.slow) return;
  const token = flow.step();
  const at = { flow, token, send: state.send, refresh };
  void tick(at, { view: state.view, follow: state.follow }, 0);
}
