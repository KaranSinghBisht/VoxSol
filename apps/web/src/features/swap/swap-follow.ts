import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from '@solana/kit';
import { unavailable, type ApiOutcome } from '@/features/auth/api-outcome';
import type { ChainVerdict } from '@/features/send/send-follow-view';
import type { SwapStatusResponse } from './contract';
import type { SwapAnswer, SwapCall } from './swap-api';
import type { FollowStep, Refresh, SwapFlow } from './swap-flow';
import type { SwapSignedRecord } from './swap-memory';
import {
  MAX_POLLS,
  POLL_INTERVAL_MS,
  SUBMIT_TIMEOUT_MS,
  type FollowTarget,
  type Following,
  type PreparedSwap,
} from './swap-state';
import { swapVerdict } from './swap-verdict';

/** One signed swap being followed (as sends' send-follow.ts). */
interface Follower {
  readonly flow: SwapFlow;
  readonly token: number;
  readonly target: FollowTarget;
  readonly refresh: Refresh;
  readonly examined: Set<string>;
  /** The finalized slot at which the bound was first seen passed (swap-verdict.ts). */
  readonly passed: { slot: bigint | null };
  step: FollowStep;
  polls: number;
  submitting: boolean;
  decided: boolean;
}

const MAX_RESUBMITS = 2;

/** The wallet's own signature, read from the signed bytes in this browser. */
function walletSignatureOf(signedWire: string, wallet: string): string {
  const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(signedWire));
  const bytes = transaction.signatures[wallet as keyof typeof transaction.signatures];
  return bytes ? getBase58Decoder().decode(bytes) : '';
}

const live = (f: Follower) => f.flow.isCurrent(f.token) && !f.decided;

function show(f: Follower): void {
  const { view, follow } = f.step;
  f.flow.set(f.token, {
    phase: 'confirming',
    target: f.target,
    view,
    slow: f.polls >= MAX_POLLS,
    follow,
  });
}

function next(f: Follower): void {
  if (!live(f)) return;
  show(f);
  if (f.polls >= MAX_POLLS) return;
  f.flow.later(f.token, POLL_INTERVAL_MS, () => {
    f.flow.track('chain read', () => tick(f));
  });
}

/** Moves the swap on once this browser's own RPC decided; false while it hasn't. */
function decide(f: Follower, verdict: ChainVerdict, transactionId: string | null): boolean {
  if (verdict === 'undecided') return false;
  const { flow, token, target } = f;
  f.decided = true;
  flow.track('server status', () => flow.deps.api.status(target.proposalId));
  if (verdict !== 'unconfirmable' && target.ownSignature) {
    const { signature } = f.step.follow;
    const record = {
      signature,
      lifeBound: target.lifeBound,
      walletPays: target.walletPays,
      fromSlot: target.fromSlot,
      verdict,
    };
    flow.deps.memory.remember(target.proposalId, record);
  }
  if (verdict === 'final') {
    flow.set(token, {
      phase: 'swapped',
      target,
      transactionId: transactionId ?? f.step.follow.signature,
    });
    flow.deps.onFinalized();
  } else if (verdict === 'landed_failed') {
    flow.set(token, { phase: 'failed', target, failure: 'transaction_failed' });
  } else if (verdict === 'unconfirmable') {
    flow.set(token, { phase: 'unconfirmed', target, follow: f.step.follow });
  } else if (
    f.step.follow.then === 'refresh' &&
    target.swap !== null &&
    flow.deps.now() < target.expiresAt
  ) {
    f.refresh(flow, target.swap);
  } else {
    flow.set(token, { phase: 'failed', target, failure: 'expired_unlanded' });
  }
  return true;
}

function withTimeout<T>(f: Follower, promise: Promise<T>, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: T) => {
      if (!done) resolve(value);
      done = true;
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

const answered = (f: Follower, call: SwapCall<SwapStatusResponse>) =>
  withTimeout(f, call, unavailable());

/** The words for what the server last said; only `blockhash_expired` asks for a fresh quote later. */
export function stepOfSubmit(
  outcome: ApiOutcome<SwapAnswer<SwapStatusResponse>>,
  follow: Following,
): FollowStep {
  if (outcome.kind !== 'ok' || outcome.value.kind === 'not_available')
    return { view: 'unknown', follow };
  const answer = outcome.value;
  if (answer.kind === 'refused') {
    const then = answer.error.error === 'blockhash_expired' ? 'refresh' : 'fail';
    return { view: 'unknown', follow: { ...follow, then } };
  }
  const status = answer.value;
  const hint = status.transactionId ?? follow.hint;
  if (status.status === 'finalized') return { view: 'server_final', follow: { ...follow, hint } };
  if (status.status === 'submitted') return { view: 'submitted', follow: { ...follow, hint } };
  const then = status.status === 'pending' || status.status === 'approved' ? follow.then : 'fail';
  return { view: 'unknown', follow: { ...follow, then } };
}

/** The server never got it: post again up to twice, then cancel as a fence. The chain still decides. */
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
  const fenced =
    answer.kind === 'ok' && answer.value.kind === 'ok' && answer.value.value.status === 'cancelled';
  return { view: 'unknown', follow: { ...follow, fenced, then: 'fail' } };
}

async function askServer(f: Follower): Promise<FollowStep> {
  const outcome = await answered(f, f.flow.deps.api.status(f.target.proposalId));
  if (outcome.kind !== 'ok' || outcome.value.kind !== 'ok') return f.step;
  const step = stepOfSubmit(outcome, f.step.follow);
  const status = outcome.value.value.status;
  return status === 'pending' || status === 'approved' ? resubmitOrFence(f, step) : step;
}

async function tick(f: Follower): Promise<void> {
  f.polls += 1;
  const { signature, hint } = f.step.follow;
  const search = {
    wallet: f.flow.deps.wallet,
    signature,
    hint,
    examined: f.examined,
    passed: f.passed,
  };
  const reading = await swapVerdict(f.flow.deps.chain, search, f.target);
  if (!live(f) || decide(f, reading.verdict, reading.transactionId)) return;
  if (!f.submitting) {
    const step = await askServer(f);
    if (!live(f)) return;
    f.step = step;
  }
  next(f);
}

function follower(
  flow: SwapFlow,
  token: number,
  target: FollowTarget,
  refresh: Refresh,
  step: FollowStep,
): Follower {
  return {
    flow,
    token,
    target,
    refresh,
    step,
    examined: new Set(),
    passed: { slot: null },
    polls: 0,
    submitting: false,
    decided: false,
  };
}

function begin(f: Follower): void {
  show(f);
  f.flow.track('chain read', () => tick(f));
}

/** A signature this browser made for the proposal without a "never" verdict, or null. */
export function unprovenSignature(flow: SwapFlow, proposalId: string): SwapSignedRecord | null {
  const record = flow.deps.memory.recall(proposalId);
  return record !== null && record.verdict !== 'never' ? record : null;
}

export interface OwnProposal {
  readonly proposalId: string;
  readonly expiresAt: number;
  readonly pendingOnServer: boolean;
}

/** Follows a signature this browser made earlier, with the bound, payer and verdict it kept. */
export function followOwnSignature(
  flow: SwapFlow,
  token: number,
  proposal: OwnProposal,
  record: SwapSignedRecord,
  refresh: Refresh,
): void {
  const target = {
    ...proposal,
    lifeBound: record.lifeBound,
    swap: null,
    ownSignature: true,
    walletPays: record.walletPays,
    fromSlot: record.fromSlot,
  };
  followResumed(flow, token, target, record, refresh);
}

/** Follows a signature it didn't just sign: nothing is posted, and a kept verdict stands. */
export function followResumed(
  flow: SwapFlow,
  token: number,
  target: FollowTarget,
  resumed: Pick<SwapSignedRecord, 'signature' | 'verdict'>,
  refresh: Refresh,
): void {
  const follow: Following = {
    signedWire: null,
    signature: resumed.signature,
    hint: null,
    resubmits: MAX_RESUBMITS,
    fenced: false,
    then: 'fail',
  };
  const f = follower(flow, token, target, refresh, { view: 'submitted', follow });
  if (resumed.verdict === null || !decide(f, resumed.verdict, null)) begin(f);
}

/** The target of a signature made here just now for `swap`. */
function ownTarget(swap: PreparedSwap, pendingOnServer: boolean): FollowTarget {
  const { proposalId, lifeBound, expiresAt, walletPays, checkedSlot: fromSlot } = swap;
  return {
    proposalId,
    lifeBound,
    expiresAt,
    swap,
    ownSignature: true,
    walletPays,
    fromSlot,
    pendingOnServer,
  };
}

async function claimAndPost(
  flow: SwapFlow,
  token: number,
  swap: PreparedSwap,
  signedWire: string,
  refresh: Refresh,
) {
  const signature = walletSignatureOf(signedWire, flow.deps.wallet);
  const { proposalId, lifeBound, expiresAt, walletPays } = swap;
  const prior = unprovenSignature(flow, proposalId);
  if (prior !== null && prior.signature !== signature) {
    followOwnSignature(
      flow,
      token,
      { proposalId, expiresAt, pendingOnServer: false },
      prior,
      refresh,
    );
    return;
  }
  const fromSlot = swap.checkedSlot;
  flow.deps.memory.remember(proposalId, {
    signature,
    lifeBound,
    walletPays,
    fromSlot,
    verdict: null,
  });
  const follow: Following = {
    signedWire,
    signature,
    hint: null,
    resubmits: 0,
    fenced: false,
    then: 'fail',
  };
  const target = ownTarget(swap, false);
  const f = follower(flow, token, target, refresh, { view: 'sending', follow });
  f.submitting = true;
  begin(f);
  const outcome = await answered(f, flow.deps.api.submit(proposalId, signedWire));
  if (!live(f)) return;
  f.submitting = false;
  f.step = stepOfSubmit(outcome, f.step.follow);
  show(f);
}

/** holdStale's work, under the proposal's lock. */
function holdStaleLocked(
  flow: SwapFlow,
  token: number,
  swap: PreparedSwap,
  signedWire: string,
  refresh: Refresh,
): void {
  const signature = walletSignatureOf(signedWire, flow.deps.wallet);
  const { proposalId, lifeBound, expiresAt, walletPays, checkedSlot: fromSlot } = swap;
  const prior = unprovenSignature(flow, proposalId);
  if (prior !== null && prior.signature !== signature) {
    // Another tab's signature, perhaps posted and able to land: follow it.
    // This one was never sent, so it can't land; it is dropped.
    const proposal = { proposalId, expiresAt, pendingOnServer: false };
    followOwnSignature(flow, token, proposal, prior, refresh);
    return;
  }
  if (prior === null) {
    flow.deps.memory.remember(proposalId, {
      signature,
      lifeBound,
      walletPays,
      fromSlot,
      verdict: null,
    });
  }
  const follow: Following = {
    signedWire: null,
    signature,
    hint: null,
    resubmits: MAX_RESUBMITS,
    fenced: false,
    then: 'refresh',
  };
  begin(follower(flow, token, ownTarget(swap, true), refresh, { view: 'unknown', follow }));
}

/**
 * A signature that came back from the passkey after its quote was no
 * longer fresh (under 15 seconds left): never posted. Under the proposal's
 * lock, as a post is: when another tab of this browser already holds an
 * unproven signature for the proposal, that one is followed and this one
 * dropped, never saved over it. Otherwise it is remembered and followed
 * like any other until the chain proves it can no longer land; then a
 * fresh quote is fetched for a new tap. Where that can't be proven
 * (someone else would have paid the fee) it ends in "couldn't confirm",
 * with Cancel.
 */
export function holdStale(
  flow: SwapFlow,
  token: number,
  swap: PreparedSwap,
  signedWire: string,
  refresh: Refresh,
): void {
  flow.track('hold', () =>
    flow.deps.lock(`voxsol.swap.${swap.proposalId}`, () => {
      holdStaleLocked(flow, token, swap, signedWire, refresh);
      return Promise.resolve();
    }),
  );
}

/** Follows a signed swap, holding the proposal's lock across this browser's tabs. */
export function submitSigned(
  flow: SwapFlow,
  token: number,
  swap: PreparedSwap,
  signedWire: string,
  refresh: Refresh,
): void {
  flow.track('submit', () =>
    flow.deps.lock(`voxsol.swap.${swap.proposalId}`, () =>
      claimAndPost(flow, token, swap, signedWire, refresh),
    ),
  );
}

/** "Check again" after reading stopped, or after "couldn't confirm". */
export function checkAgain(flow: SwapFlow, refresh: Refresh): void {
  const state = flow.state();
  const stopped = (state.phase === 'confirming' && state.slow) || state.phase === 'unconfirmed';
  if (!stopped) return;
  const view = state.phase === 'confirming' ? state.view : 'unknown';
  const f = follower(flow, flow.step(), state.target, refresh, { view, follow: state.follow });
  flow.track('chain read', () => tick(f));
}
