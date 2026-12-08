import 'server-only';
import { finalizedHeightOn } from '@/features/chain/server/finalized-height';
import { describeError } from '@/observability/error-detail';
import type { SendStatusJson, SubmitRequest } from '../contract';
import type { IssuedTransaction, SendServerDeps, SendUser, StoredSend } from './deps';
import { walletFor } from './plan-steps';
import { notOpen, statusOf, wasClaimed } from './proposal-status';
import { approvalAudit, ledgerEntry } from './records';
import { answer, fromChain, guarded, refuse, type SendResult } from './result';
import { readSignedTransaction, type SignedSend } from './signed-transaction';

/**
 * Blocks of margin before a blockhash's last valid height: closer than
 * this, the transaction might not land in time, so the browser is asked to
 * fetch a fresh one rather than spend the proposal on a send that fails.
 */
export const BLOCKHASH_MARGIN = 10n;

const SUBMITTED = (signature: string): SendStatusJson => ({
  status: 'submitted',
  signature,
  failure: null,
});

/**
 * Sends a claimed transaction once. Anything but the node's own refusal in
 * preflight is reported as submitted: whether it lands is status.ts's to
 * read from the chain, never a guess here.
 */
async function sendClaimed(
  deps: SendServerDeps,
  userId: string,
  proposal: StoredSend,
  signed: SignedSend,
): Promise<SendResult<SendStatusJson>> {
  let outcome: 'accepted' | 'rejected' | 'unknown';
  try {
    outcome = await deps.chain.sendTransaction(signed.wire);
  } catch (error) {
    deps.log('send.send_unknown', { error: describeError(error) });
    outcome = 'unknown';
  }
  if (outcome !== 'rejected') return answer(SUBMITTED(signed.signature));
  const failure = { code: 'rejected', signature: signed.signature, slot: null };
  await deps.store.fail(userId, proposal.id, failure);
  return answer({ status: 'failed', signature: signed.signature, failure: 'rejected' });
}

/**
 * The issued transaction the signed one is, by its message hash, and only
 * while its blockhash still has BLOCKHASH_MARGIN blocks to go on the
 * server's own RPC: otherwise `transaction_mismatch` or `blockhash_expired`.
 */
export async function issuedFor(
  deps: SendServerDeps,
  userId: string,
  proposalId: string,
  signed: SignedSend,
): Promise<IssuedTransaction | 'transaction_mismatch' | 'blockhash_expired'> {
  const issued = await deps.store.issuedTransactions(userId, proposalId);
  const match = issued.find((each) => each.messageHash === signed.messageHash);
  if (match === undefined) return 'transaction_mismatch';
  const height = await fromChain(() => deps.chain.blockHeight('confirmed'));
  return height + BLOCKHASH_MARGIN >= match.lastValidBlockHeight ? 'blockhash_expired' : match;
}

async function submit(
  user: SendUser,
  proposalId: string,
  request: SubmitRequest,
  deps: SendServerDeps,
): Promise<SendResult<SendStatusJson>> {
  const owner = walletFor(user, null);
  if (!owner.ok) return refuse(owner.error);
  const proposal = await deps.store.findProposal(user.id, proposalId);
  if (proposal === null) return refuse('proposal_not_found');
  if (wasClaimed(proposal)) return answer(statusOf(proposal, deps.clock()));
  const closed = proposal.status === 'approved' ? null : notOpen(proposal, deps.clock());
  if (closed !== null) return refuse(closed);
  const signed = await readSignedTransaction(request.transaction, owner.wallet);
  if (!signed.ok) return refuse(signed.error);
  const issued = await issuedFor(deps, user.id, proposalId, signed.value);
  if (typeof issued === 'string') return refuse(issued);
  const record = {
    finalizedHeight: await finalizedHeightOn(deps.chain, deps.log, 'send_submit'),
    signature: signed.value.signature,
    claimed: { messageHash: issued.messageHash, lastValidBlockHeight: issued.lastValidBlockHeight },
    approval: approvalAudit(proposal),
    ledger: ledgerEntry(proposal, signed.value.signature, issued),
  };
  const claim = await deps.store.claim(user.id, proposalId, record);
  if (claim.outcome === 'already_claimed') return answer(statusOf(claim.proposal, deps.clock()));
  if (claim.outcome === 'expired') return refuse('expired');
  if (claim.outcome === 'not_claimable') return refuse('not_pending');
  if (claim.outcome === 'in_flight') return refuse('send_in_flight');
  return sendClaimed(deps, user.id, proposal, signed.value);
}

/**
 * POST /api/sends/{id}/submit: the signed transaction. The server checks it
 * is one it issued for this proposal (by its message hash), that its only
 * signer is the user's wallet with a valid signature, and that its
 * blockhash still has time; then claims the proposal (the database's
 * submit claim: exactly one caller wins, and the approval, signature and a
 * pending ledger entry are written with the claim), and only the winner
 * sends it, once, through the server's RPC. A second submit, at the same
 * moment or later, sends nothing and reports the send as it stands.
 */
export function submitSend(
  user: SendUser,
  proposalId: string,
  request: SubmitRequest,
  deps: SendServerDeps,
): Promise<SendResult<SendStatusJson>> {
  return guarded(deps.log, 'submit', () => submit(user, proposalId, request, deps));
}
