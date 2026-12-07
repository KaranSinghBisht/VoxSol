import 'server-only';
import type { SendStatusJson } from '../contract';
import type { SendServerDeps, SendUser, SignatureState, StoredSend } from './deps';
import { statusOf } from './proposal-status';
import { answer, fromChain, guarded, refuse, type SendResult } from './result';

const STILL_CONFIRMING = (signature: string): SendStatusJson => ({
  status: 'submitted',
  signature,
  failure: null,
});

/** Records a landed transaction's outcome: finalized, or failed with only the fee paid. */
async function recordLanded(
  deps: SendServerDeps,
  userId: string,
  proposal: StoredSend,
  signature: string,
  landed: Extract<SignatureState, { state: 'finalized' }>,
): Promise<SendStatusJson> {
  if (!landed.failed) {
    await deps.store.finalize(userId, proposal.id, signature, landed.slot);
    return { status: 'finalized', signature, failure: null };
  }
  const failure = { code: 'transaction_failed', signature, slot: landed.slot };
  await deps.store.fail(userId, proposal.id, failure);
  return { status: 'failed', signature, failure: 'transaction_failed' };
}

/**
 * The last block height the submitted transaction can land at: the claimed
 * one's, which the claim recorded; for a proposal claimed without one (from
 * before migration 0010), the highest of every issued transaction's. With
 * nothing on record it can't tell: null, and the send stays submitted.
 */
async function lastLandingHeight(
  deps: SendServerDeps,
  userId: string,
  proposal: StoredSend,
): Promise<bigint | null> {
  if (proposal.claimed !== null) return proposal.claimed.lastValidBlockHeight;
  const issued = await deps.store.issuedTransactions(userId, proposal.id);
  if (issued.length === 0) {
    deps.log('send.status_without_issued', { step: 'status' });
    return null;
  }
  return issued.reduce(
    (max, each) => (each.lastValidBlockHeight > max ? each.lastValidBlockHeight : max),
    0n,
  );
}

/** Whether the finalized chain is past the last height the submitted transaction can land at. */
async function pastLanding(
  deps: SendServerDeps,
  userId: string,
  proposal: StoredSend,
): Promise<boolean> {
  const last = await lastLandingHeight(deps, userId, proposal);
  if (last === null) return false;
  const height = await fromChain(() => deps.chain.blockHeight('finalized'));
  return height > last;
}

/**
 * A submitted send's outcome from the chain. Finalized: recorded as sent,
 * or as failed if it landed with an error. Processed or confirmed: still
 * confirming. Not found: if the finalized chain is past the claimed
 * transaction's last valid height, it can never land, which is read once more (it may have landed
 * between the two reads) and then recorded as failed with nothing sent;
 * otherwise still confirming. Never "unknown" forever.
 */
async function settle(
  deps: SendServerDeps,
  userId: string,
  proposal: StoredSend,
  signature: string,
): Promise<SendStatusJson> {
  const seen = await fromChain(() => deps.chain.signatureStatus(signature));
  if (seen.state === 'finalized') return recordLanded(deps, userId, proposal, signature, seen);
  if (seen.state === 'pending') return STILL_CONFIRMING(signature);
  if (!(await pastLanding(deps, userId, proposal))) return STILL_CONFIRMING(signature);
  const again = await fromChain(() => deps.chain.signatureStatus(signature));
  if (again.state === 'finalized') return recordLanded(deps, userId, proposal, signature, again);
  if (again.state === 'pending') return STILL_CONFIRMING(signature);
  const failure = { code: 'expired_unlanded', signature, slot: null };
  await deps.store.fail(userId, proposal.id, failure);
  return { status: 'failed', signature, failure: 'expired_unlanded' };
}

async function status(
  user: SendUser,
  proposalId: string,
  deps: SendServerDeps,
): Promise<SendResult<SendStatusJson>> {
  const proposal = await deps.store.findProposal(user.id, proposalId);
  if (proposal === null) return refuse('proposal_not_found');
  const signature = proposal.transactionSignature;
  if (proposal.status !== 'submitted' || signature === null) {
    return answer(statusOf(proposal, deps.clock()));
  }
  return answer(await settle(deps, user.id, proposal, signature));
}

/**
 * GET /api/sends/{id}: where the send stands. A submitted one is looked up
 * on chain and moved, with its ledger entry, to finalized or failed when
 * the chain has decided (see settle).
 */
export function sendStatus(
  user: SendUser,
  proposalId: string,
  deps: SendServerDeps,
): Promise<SendResult<SendStatusJson>> {
  return guarded(deps.log, 'status', () => status(user, proposalId, deps));
}
