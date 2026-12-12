import 'server-only';
import type { Address } from '@solana/kit';
import { markBalanceRefresh } from '@/features/portfolio/server/balance-refresh';
import type { SendStatusJson } from '../contract';
import type { Landed, SendServerDeps, SendUser, StoredSend } from './deps';
import { statusOf } from './proposal-status';
import { answer, ChainFault, fromChain, guarded, refuse, type SendResult } from './result';

/**
 * How many blocks past a transaction's last valid height the server takes
 * its RPC's "not found" (with the history searched) as proof on its own.
 * A default Agave node's ledger holds far more than this; Helius states no
 * window for getSignatureStatuses (checked 7 Dec 2026). Further back, the
 * provider's archive (getTransaction, which Helius documents as complete
 * from genesis) must also have no such transaction.
 */
export const STATUS_HISTORY_BLOCKS = 10_000n;

/** What settling needs: the store, the server's RPC and its log. */
export type SettleDeps = Pick<SendServerDeps, 'store' | 'chain' | 'log'>;

const STILL_CONFIRMING = (signature: string): SendStatusJson => ({
  status: 'submitted',
  signature,
  failure: null,
});

/** Records a landed transaction's outcome: finalized, or failed with only the fee paid. */
async function recordLanded(
  deps: SettleDeps,
  userId: string,
  proposal: StoredSend,
  signature: string,
  landed: Landed,
  wallet: Address | null,
): Promise<SendStatusJson> {
  if (!landed.failed) {
    await deps.store.finalize(userId, proposal.id, signature, landed.slot);
    // The portfolio cache lives on this instance. A job on another one has no wallet here.
    if (wallet !== null) markBalanceRefresh(wallet);
    return { status: 'finalized', signature, failure: null };
  }
  const failure = { code: 'transaction_failed', signature, slot: landed.slot };
  await deps.store.fail(userId, proposal.id, failure);
  return { status: 'failed', signature, failure: 'transaction_failed' };
}

/**
 * The last block height the submitted transaction can land at: the claimed
 * one's, which the claim recorded; for a proposal claimed without one (from
 * before migration 0011), the highest of every issued transaction's. With
 * nothing on record it can't tell: null, and the send stays submitted.
 */
async function lastLandingHeight(
  deps: SettleDeps,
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

/**
 * The transaction is proven never to have landed and never to be able to:
 * recorded as failed with nothing sent. Past STATUS_HISTORY_BLOCKS, only
 * once the archive has no such transaction either; if it has, that outcome
 * is recorded instead.
 */
async function neverLanded(
  deps: SettleDeps,
  userId: string,
  proposal: StoredSend,
  signature: string,
  pastBy: bigint,
  wallet: Address | null,
): Promise<SendStatusJson> {
  if (pastBy > STATUS_HISTORY_BLOCKS) {
    const archived = await fromChain(() => deps.chain.archivedTransaction(signature));
    if (archived.state === 'finalized') {
      return recordLanded(deps, userId, proposal, signature, archived, wallet);
    }
  }
  const failure = { code: 'expired_unlanded', signature, slot: null };
  await deps.store.fail(userId, proposal.id, failure);
  return { status: 'failed', signature, failure: 'expired_unlanded' };
}

/**
 * A submitted send's outcome from the server's RPC. Finalized: recorded as
 * sent, or as failed if it landed with an error. Processed or confirmed:
 * still confirming. Not found: if the finalized height (read with its slot)
 * is past the claimed transaction's last valid height, the status is read
 * once more (it may have landed between the reads); that answer must come
 * from a node at or past the height's slot, or the RPC is unusable
 * (`chain_unavailable`) and nothing is decided. Still not found: it can
 * never land (neverLanded). Otherwise still confirming.
 */
export async function settleSubmitted(
  deps: SettleDeps,
  userId: string,
  proposal: StoredSend,
  signature: string,
  wallet: Address | null = null,
): Promise<SendStatusJson> {
  const seen = await fromChain(() => deps.chain.signatureStatus(signature));
  if (seen.state === 'finalized') {
    return recordLanded(deps, userId, proposal, signature, seen, wallet);
  }
  if (seen.state === 'pending') return STILL_CONFIRMING(signature);
  const last = await lastLandingHeight(deps, userId, proposal);
  if (last === null) return STILL_CONFIRMING(signature);
  const point = await fromChain(() => deps.chain.finalizedPoint());
  if (point.height <= last) return STILL_CONFIRMING(signature);
  const again = await fromChain(() => deps.chain.signatureStatus(signature));
  if (again.state === 'finalized') {
    return recordLanded(deps, userId, proposal, signature, again, wallet);
  }
  if (again.state === 'pending') return STILL_CONFIRMING(signature);
  if (again.contextSlot < point.slot) {
    throw new ChainFault(
      new RangeError('The status came from a node behind the finalized height.'),
    );
  }
  return neverLanded(deps, userId, proposal, signature, point.height - last, wallet);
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
  return answer(await settleSubmitted(deps, user.id, proposal, signature, user.wallet));
}

/**
 * GET /api/sends/{id}: where the send stands. A submitted one is looked up
 * on chain and moved, with its ledger entry, to finalized or failed when
 * the chain has decided (see settleSubmitted).
 */
export function sendStatus(
  user: SendUser,
  proposalId: string,
  deps: SendServerDeps,
): Promise<SendResult<SendStatusJson>> {
  return guarded(deps.log, 'status', () => status(user, proposalId, deps));
}
