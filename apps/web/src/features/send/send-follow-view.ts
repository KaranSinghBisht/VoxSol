import type { ApiOutcome } from '@/features/auth/api-outcome';
import type { SignatureSeen } from '@/features/chain/browser-chain';
import type { ChainResult } from '@/features/chain/json-rpc';
import type { SendStatusResponse } from './contract';
import type { SendAnswer } from './send-api';
import type { ConfirmView, Following } from './send-state';

/**
 * Pure readings for following a signed send (send-follow.ts): what this
 * browser's own RPC says about it, and what the server's answers change
 * about the words on screen. The server's words never decide an outcome.
 */

/** The reads a signed send is followed with, on this browser's own RPC (features/chain). */
export interface AfterSignatureChain {
  readonly signatureStatus: (signature: string) => Promise<ChainResult<SignatureSeen>>;
  readonly finalizedHeight: () => Promise<ChainResult<bigint>>;
}

/**
 * - final: finalized without error;
 * - landed_failed: finalized with an error (only the fee was paid);
 * - never: not found anywhere, with the finalized chain past the life
 *   bound, so it can never land: nothing left the wallet;
 * - undecided: anything else, a failed read included.
 */
export type ChainVerdict = 'final' | 'landed_failed' | 'never' | 'undecided';

/**
 * What this browser's own RPC says about a signed send. The finalized
 * height is read before the signature's status: if the transaction landed
 * at or below the bound, that block was already finalized when the status
 * was read, so "not found" then means it never will.
 */
export async function chainVerdict(
  chain: AfterSignatureChain,
  signature: string,
  lifeBound: bigint,
): Promise<ChainVerdict> {
  const height = await chain.finalizedHeight();
  const seen = await chain.signatureStatus(signature);
  if (!seen.ok) return 'undecided';
  if (seen.value.state === 'finalized') return seen.value.failed ? 'landed_failed' : 'final';
  if (seen.value.state === 'pending' || !height.ok) return 'undecided';
  return height.value > lifeBound ? 'never' : 'undecided';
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
