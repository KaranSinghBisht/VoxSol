import { getBase64Encoder, getSignatureFromTransaction, getTransactionDecoder } from '@solana/kit';
import { unavailable } from '@/features/auth/api-outcome';
import type { SendStatusResponse } from './contract';
import type { SendCall } from './send-api';
import type { Flow } from './send-flow';
import {
  chainVerdict,
  neverClaimed,
  stepOfStatus,
  stepOfSubmit,
  type ChainVerdict,
  type FollowStep,
} from './send-follow-view';
import {
  MAX_POLLS,
  MAX_RESUBMITS,
  POLL_INTERVAL_MS,
  SUBMIT_TIMEOUT_MS,
  type FollowTarget,
  type Following,
  type PreparedSend,
} from './send-state';
import type { SettledVerdict, SignedRecord } from './signed-memory';

/** Asks for a fresh copy and a new tap (send-steps.ts). */
export type Refresh = (flow: Flow, send: PreparedSend) => void;

/** One signed send being followed: what is known so far, changed as answers arrive. */
interface Follower {
  readonly flow: Flow;
  readonly token: number;
  readonly target: FollowTarget;
  readonly refresh: Refresh;
  step: FollowStep;
  polls: number;
  /** The first submit is still on its way: no posting again meanwhile. */
  submitting: boolean;
  decided: boolean;
}

/** The wallet's signature, read from the signed bytes in this browser. */
function signatureOf(signedWire: string): string {
  const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(signedWire));
  return getSignatureFromTransaction(transaction);
}

function live(f: Follower): boolean {
  return f.flow.isCurrent(f.token) && !f.decided;
}

function show(f: Follower): void {
  const { view, follow } = f.step;
  const slow = f.polls >= MAX_POLLS;
  f.flow.set(f.token, { phase: 'confirming', target: f.target, view, slow, follow });
}

/** Shows where the send stands, and reads again after a moment, until MAX_POLLS. */
function next(f: Follower): void {
  if (!live(f)) return;
  show(f);
  if (f.polls >= MAX_POLLS) return;
  f.flow.later(f.token, POLL_INTERVAL_MS, () => {
    f.flow.track('chain read', () => tick(f));
  });
}

/** Lets the server settle its records; its answer decides nothing here. */
function nudgeServer(f: Follower): void {
  f.flow.track('server status', () => f.flow.deps.api.status(f.target.proposalId));
}

/** The chain shows it can never land: a fresh copy for a new tap, or a failure with nothing sent. */
function afterNever(f: Follower): void {
  const { send } = f.target;
  if (f.step.follow.then === 'refresh' && send !== null && f.flow.deps.now() < send.expiresAt) {
    f.refresh(f.flow, send);
    return;
  }
  f.flow.set(f.token, { phase: 'failed', target: f.target, failure: 'expired_unlanded' });
}

/**
 * Moves the send on when this browser's own RPC has decided; false while it
 * hasn't. The first conclusive reading of a signature made here is
 * remembered, so it stays settled after a reload, even once the RPC's
 * history window has passed.
 */
function decide(f: Follower, verdict: ChainVerdict): boolean {
  const { flow, token, target } = f;
  if (verdict === 'undecided') return false;
  f.decided = true;
  nudgeServer(f);
  if (verdict !== 'unconfirmable' && target.ownSignature) {
    const { signature } = f.step.follow;
    flow.deps.signed.remember(target.proposalId, {
      signature,
      lifeBound: target.lifeBound,
      verdict,
    });
  }
  if (verdict === 'final') {
    flow.set(token, { phase: 'sent', target, signature: f.step.follow.signature });
    flow.deps.onFinalized();
  } else if (verdict === 'landed_failed') {
    flow.set(token, { phase: 'failed', target, failure: 'transaction_failed' });
  } else if (verdict === 'unconfirmable') {
    flow.set(token, { phase: 'unconfirmed', target, follow: f.step.follow });
  } else {
    afterNever(f);
  }
  return true;
}

/**
 * The server never got the signed transaction: post it again, up to
 * MAX_RESUBMITS times; after that, cancel the proposal as a fence, so an
 * honest server can never send it. Either way the chain still decides.
 */
async function resubmitOrFence(f: Follower, step: FollowStep): Promise<FollowStep> {
  const { follow } = step;
  if (follow.then === 'refresh' || follow.fenced || follow.signedWire === null) return step;
  const { api } = f.flow.deps;
  if (follow.resubmits < MAX_RESUBMITS) {
    const again = { ...follow, resubmits: follow.resubmits + 1 };
    return stepOfSubmit(
      await answered(f, api.submit(f.target.proposalId, follow.signedWire)),
      again,
    );
  }
  const answer = await answered(f, api.cancel(f.target.proposalId));
  const cancelled =
    answer.kind === 'ok' && answer.value.kind === 'ok' && answer.value.value.status === 'cancelled';
  return { view: 'unknown', follow: { ...follow, fenced: cancelled, then: 'fail' } };
}

/** What the server says now, for the words on screen and to post again if it never got it. */
async function askServer(f: Follower): Promise<FollowStep> {
  const outcome = await answered(f, f.flow.deps.api.status(f.target.proposalId));
  if (outcome.kind !== 'ok' || outcome.value.kind !== 'ok') return f.step;
  const status = outcome.value.value;
  const step = stepOfStatus(status, f.step.follow);
  return neverClaimed(status) ? resubmitOrFence(f, step) : step;
}

/**
 * One reading. This browser's own RPC decides (send-follow-view.ts):
 * finalized is sent or failed with the fee paid; provably never landed is
 * failed with nothing sent (or, after the server's `blockhash_expired`, a
 * fresh copy); past what it can prove is "couldn't confirm". Until then it
 * is still confirming, whatever the server says.
 */
async function tick(f: Follower): Promise<void> {
  f.polls += 1;
  const { signature } = f.step.follow;
  const { lifeBound, ownSignature } = f.target;
  const verdict = await chainVerdict(f.flow.deps.chain, signature, lifeBound, ownSignature);
  if (!live(f) || decide(f, verdict)) return;
  if (!f.submitting) {
    const step = await askServer(f);
    if (!live(f)) return;
    f.step = step;
  }
  next(f);
}

/** `promise`, or `fallback` once SUBMIT_TIMEOUT_MS pass without it. */
function withTimeout<T>(f: Follower, promise: Promise<T>, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: T) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    const cancel = f.flow.deps.schedule(() => {
      finish(fallback);
    }, SUBMIT_TIMEOUT_MS);
    void promise.then(
      (value) => {
        cancel();
        finish(value);
      },
      () => {
        cancel();
        finish(fallback);
      },
    );
  });
}

/**
 * A route call while following: its answer, or "unavailable" once
 * SUBMIT_TIMEOUT_MS pass without one, so a call that never answers can't
 * stop the reads.
 */
function answered(f: Follower, call: SendCall<SendStatusResponse>): SendCall<SendStatusResponse> {
  return withTimeout(f, call, unavailable());
}

async function submitOnce(f: Follower, signedWire: string): Promise<void> {
  const outcome = await answered(f, f.flow.deps.api.submit(f.target.proposalId, signedWire));
  if (!live(f)) return;
  f.submitting = false;
  f.step = stepOfSubmit(outcome, f.step.follow);
  show(f);
}

function follower(
  flow: Flow,
  token: number,
  target: FollowTarget,
  refresh: Refresh,
  step: FollowStep,
): Follower {
  return { flow, token, target, refresh, step, polls: 0, submitting: false, decided: false };
}

/**
 * A signature this browser made for the proposal that its own RPC hasn't
 * proven never landed, or null. While there is one, no second signature is
 * made for that proposal, nor posted: the first is followed instead. An
 * honest server's claim would let only one through, but a hostile server
 * holding two signed transactions could send both.
 */
export function unprovenSignature(flow: Flow, proposalId: string): SignedRecord | null {
  const record = flow.deps.signed.recall(proposalId);
  return record !== null && record.verdict !== 'never' ? record : null;
}

/** The proposal a remembered signature is followed for. */
export interface OwnProposal {
  readonly proposalId: string;
  readonly expiresAt: number;
  readonly pendingOnServer: boolean;
}

/** Follows a signature this browser made earlier, as its own: with the bound and any verdict it kept. */
export function followOwnSignature(
  flow: Flow,
  token: number,
  proposal: OwnProposal,
  record: SignedRecord,
  refresh: Refresh,
): void {
  const target = { ...proposal, lifeBound: record.lifeBound, send: null, ownSignature: true };
  followResumed(flow, token, target, record, refresh);
}

/**
 * The check, the memory and the first post of a signed send, run holding
 * the proposal's lock: if another tab signed this proposal meanwhile, these
 * bytes are never posted, and that tab's signature is followed instead.
 * Otherwise the signature is remembered as this browser's own, the chain
 * is read at once, and the post goes alongside; the lock is let go once the
 * post answers (at most SUBMIT_TIMEOUT_MS), so a tab waiting on it then
 * finds this signature remembered.
 */
async function claimAndPost(
  flow: Flow,
  token: number,
  send: PreparedSend,
  signedWire: string,
  refresh: Refresh,
): Promise<void> {
  const signature = signatureOf(signedWire);
  const { proposalId, lifeBound, expiresAt } = send;
  const prior = unprovenSignature(flow, proposalId);
  if (prior !== null && prior.signature !== signature) {
    const proposal = { proposalId, expiresAt, pendingOnServer: false };
    followOwnSignature(flow, token, proposal, prior, refresh);
    return;
  }
  flow.deps.signed.remember(proposalId, { signature, lifeBound, verdict: null });
  const follow: Following = { signedWire, signature, resubmits: 0, fenced: false, then: 'fail' };
  const target = {
    proposalId,
    lifeBound,
    expiresAt,
    send,
    ownSignature: true,
    pendingOnServer: false,
  };
  const f = follower(flow, token, target, refresh, { view: 'sending', follow });
  f.submitting = true;
  begin(f);
  await submitOnce(f, signedWire);
}

/** The lock a proposal's signed sends take turns on, across this browser's tabs. */
export function sendLockName(proposalId: string): string {
  return `voxsol.send.${proposalId}`;
}

/**
 * Follows a signed send (claimAndPost), holding the proposal's lock across
 * this browser's tabs (send-lock.ts), so of two tabs that both signed it,
 * only one posts. Where the browser has no Web Locks API, it runs at once,
 * as it did before the lock: each tab still checks the other's signature
 * in local storage first.
 */
export function submitSigned(
  flow: Flow,
  token: number,
  send: PreparedSend,
  signedWire: string,
  refresh: Refresh,
): void {
  flow.track('submit', () =>
    flow.deps.lock(sendLockName(send.proposalId), () =>
      claimAndPost(flow, token, send, signedWire, refresh),
    ),
  );
}

/** Shows the send as confirming and reads the chain at once. */
function begin(f: Follower): void {
  show(f);
  f.flow.track('chain read', () => tick(f));
}

/**
 * Follows a send this page didn't sign just now: one the server lists as
 * submitted after a reload, or in another tab. Nothing is posted again
 * (there are no signed bytes here); the chain decides as for any other,
 * and a verdict this browser already reached for it stands.
 */
export function followResumed(
  flow: Flow,
  token: number,
  target: FollowTarget,
  resumed: { readonly signature: string; readonly verdict: SettledVerdict | null },
  refresh: Refresh,
): void {
  const { signature, verdict } = resumed;
  const follow: Following = {
    signedWire: null,
    signature,
    resubmits: MAX_RESUBMITS,
    fenced: false,
    then: 'fail',
  };
  const f = follower(flow, token, target, refresh, { view: 'submitted', follow });
  if (verdict === null || !decide(f, verdict)) begin(f);
}

/** "Check again" after reading stopped, or after "couldn't confirm": reads at once, then as before. */
export function checkAgain(flow: Flow, refresh: Refresh): void {
  const state = flow.state();
  const stopped = (state.phase === 'confirming' && state.slow) || state.phase === 'unconfirmed';
  if (!stopped) return;
  const token = flow.step();
  const view = state.phase === 'confirming' ? state.view : 'unknown';
  const f = follower(flow, token, state.target, refresh, { view, follow: state.follow });
  flow.track('chain read', () => tick(f));
}
