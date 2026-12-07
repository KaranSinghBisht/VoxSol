import type { ApiOutcome } from '@/features/auth/api-outcome';
import type { BrowserChain, FinalizedPoint, Sourced } from '@/features/chain/browser-chain';
import type { SendStatusResponse } from './contract';
import type { SendAnswer } from './send-api';
import type { ConfirmView, Following } from './send-state';

/**
 * Pure readings for following a signed send (send-follow.ts): what this
 * browser's own RPC says about it, and what the server's answers change
 * about the words on screen. The server's words never decide an outcome.
 */

/** The reads a signed send is followed with, on this browser's own RPC (features/chain). */
export type AfterSignatureChain = Pick<
  BrowserChain,
  'getSignatureStatus' | 'getFinalizedPoint' | 'historyWindow'
>;

/**
 * - final: finalized without error;
 * - landed_failed: finalized with an error (only the fee was paid);
 * - never: provably never landed: nothing left the wallet;
 * - unconfirmable: past what the RPC's history can prove, or not this
 *   browser's own signature to prove: the user must check their balance;
 * - undecided: anything else, a failed read included.
 */
export type ChainVerdict = 'final' | 'landed_failed' | 'never' | 'unconfirmable' | 'undecided';

/**
 * What a "not found" proves, with the finalized point read just before it:
 * - nothing until the finalized height is past the life bound;
 * - nothing unless the status came from the node that gave that height, at
 *   or past the slot that height is true at (a node behind it may simply
 *   not have seen the block yet);
 * - never-landed only within that node's history window past the bound
 *   (endpoints.ts), and only for a signature this browser made. Past the
 *   window, or on someone else's word, the browser can't confirm.
 */
export function notFoundVerdict(
  point: Sourced<FinalizedPoint>,
  status: Sourced<unknown>,
  lifeBound: bigint,
  window: bigint | null,
  ownSignature: boolean,
): ChainVerdict {
  const { height } = point.value;
  if (height <= lifeBound) return 'undecided';
  if (point.source !== status.source || status.contextSlot < point.contextSlot) return 'undecided';
  if (window === null || height > lifeBound + window || !ownSignature) return 'unconfirmable';
  return 'never';
}

/**
 * What this browser's own RPC says about a signed send. The finalized point
 * is read before the signature's status: if the transaction landed at or
 * below the bound, that block was already finalized when the status was
 * read, so "not found" then means it never will (notFoundVerdict says when
 * that reading counts).
 */
export async function chainVerdict(
  chain: AfterSignatureChain,
  signature: string,
  lifeBound: bigint,
  ownSignature: boolean,
): Promise<ChainVerdict> {
  const point = await chain.getFinalizedPoint();
  const status = await chain.getSignatureStatus(signature);
  if (!status.ok) return 'undecided';
  const seen = status.value.value;
  if (seen.state === 'finalized') return seen.failed ? 'landed_failed' : 'final';
  if (seen.state === 'pending' || !point.ok) return 'undecided';
  const window = chain.historyWindow(status.value.source);
  return notFoundVerdict(point.value, status.value, lifeBound, window, ownSignature);
}

export interface FollowStep {
  readonly view: ConfirmView;
  readonly follow: Following;
}

/** The words for a status the server reported, and whether a later "never" should fail the send. */
export function stepOfStatus(status: SendStatusResponse, follow: Following): FollowStep {
  switch (status.status) {
    case 'finalized':
      return { view: 'server_final', follow };
    case 'submitted':
      return { view: 'submitted', follow };
    case 'pending':
    case 'approved':
      return { view: 'unknown', follow };
    case 'failed':
    case 'expired':
    case 'cancelled':
      return { view: 'unknown', follow: { ...follow, then: 'fail' } };
  }
}

/**
 * What a submit's answer changes. Every answer is followed on the chain
 * the same way; only `blockhash_expired` asks, once the chain shows the
 * transaction can't land, for a fresh copy and a new tap.
 */
export function stepOfSubmit(
  outcome: ApiOutcome<SendAnswer<SendStatusResponse>>,
  follow: Following,
): FollowStep {
  if (outcome.kind !== 'ok' || outcome.value.kind === 'not_available') {
    return { view: 'unknown', follow };
  }
  const answer = outcome.value;
  if (answer.kind === 'ok') return stepOfStatus(answer.value, follow);
  const then = answer.error.error === 'blockhash_expired' ? 'refresh' : 'fail';
  return { view: 'unknown', follow: { ...follow, then } };
}

/** Whether the server says it never claimed the send: it never received the signed transaction. */
export function neverClaimed(status: SendStatusResponse): boolean {
  return status.status === 'pending' || status.status === 'approved';
}
