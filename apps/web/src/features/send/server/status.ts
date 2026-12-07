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
 * Whether no transaction issued for the proposal can still land: the
 * finalized chain is past the last valid height of every one of them. With
 * none on record (which a submit never leaves), it can't tell, and says no.
 */
async function pastEveryBlockhash(
  deps: SendServerDeps,
  userId: string,
  proposalId: string,
): Promise<boolean> {
  const issued = await deps.store.issuedTransactions(userId, proposalId);
  if (issued.length === 0) {
    deps.log('send.status_without_issued', { step: 'status' });
    return false;
  }
  const last = issued.reduce(
    (max, each) => (each.lastValidBlockHeight > max ? each.lastValidBlockHeight : max),
    0n,
  );
  const height = await fromChain(() => deps.chain.blockHeight('finalized'));
  return height > last;
}

/**
 * A submitted send's outcome from the chain. Finalized: recorded as sent,
 * or as failed if it landed with an error. Processed or confirmed: still
 * confirming. Not found: if the finalized chain is past every issued
 * blockhash, it can never land, which is read once more (it may have landed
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
  if (!(await pastEveryBlockhash(deps, userId, proposal.id))) return STILL_CONFIRMING(signature);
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
