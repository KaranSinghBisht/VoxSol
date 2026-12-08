import 'server-only';
import type { FinalizedTransaction } from '@/features/chain/swap-reads';
import type { SwapStatusJson } from '../contract';
import { feePaidBy, legsOf, transactionIdOf } from '../landed';
import type { StoredSwap, SwapServerDeps, SwapSettlement, SwapUser } from './deps';
import { searchWallet } from './find-landed';
import { approvedLegs, swapLedgerEntry } from './records';
import { answer, ChainFault, fromChain, guarded, refuse, type SwapResult } from './result';
import { statusOf } from './stored-swap';

/** What settling needs: the store, the server's RPC and its log. */
export type SettleDeps = Pick<SwapServerDeps, 'store' | 'chain' | 'log'>;

const STILL = (proposal: StoredSwap): SwapStatusJson => ({
  status: 'submitted',
  signature: proposal.signature,
  transactionId: null,
  failure: null,
});

/** The claimed transaction's minimum: the approved floor a swap that didn't swap is recorded with. */
async function claimedMinimum(deps: SettleDeps, userId: string, proposal: StoredSwap) {
  const issued = await deps.store.issuedTransactions(userId, proposal.id);
  const claimed = issued.find((each) => each.messageHash === proposal.claimed?.messageHash);
  return claimed?.minOutput ?? proposal.minOutput;
}

/** A landed transaction's outcome: finalized with its legs read back, or failed with its fee. */
async function recordLanded(
  deps: SettleDeps,
  context: { userId: string; wallet: string; proposal: StoredSwap },
  transaction: FinalizedTransaction,
): Promise<SwapStatusJson> {
  const { userId, wallet, proposal } = context;
  const id = transactionIdOf(transaction) ?? proposal.signature ?? '';
  const read = legsOf(transaction, wallet, proposal.from, proposal.to);
  const failed = transaction.meta.err !== null;
  const feePaid = feePaidBy(transaction, wallet);
  const legs =
    failed || read === null
      ? approvedLegs(proposal, await claimedMinimum(deps, userId, proposal), feePaid)
      : read;
  // A landed swap whose legs can't be read back is recorded as approved, and the line says so.
  if (!failed && read === null) deps.log('swap.legs_unreadable', { step: 'settle' });
  const status = failed ? 'failed' : 'finalized';
  const ledger = swapLedgerEntry(proposal, { signature: id, status, slot: transaction.slot, legs });
  const settlement: SwapSettlement = failed
    ? { status: 'failed', code: 'transaction_failed', slot: transaction.slot, ledger }
    : { status: 'finalized', slot: transaction.slot, ledger };
  await deps.store.settle(userId, proposal.id, settlement);
  return {
    status,
    signature: proposal.signature,
    transactionId: id,
    failure: failed ? 'transaction_failed' : null,
  };
}

/** Proven never to have landed and never to be able to: failed, nothing swapped, no fee paid. */
async function recordNever(deps: SettleDeps, userId: string, proposal: StoredSwap) {
  const signature = proposal.signature ?? '';
  const legs = approvedLegs(proposal, await claimedMinimum(deps, userId, proposal), 0n);
  const ledger = swapLedgerEntry(proposal, { signature, status: 'failed', slot: null, legs });
  await deps.store.settle(userId, proposal.id, {
    status: 'failed',
    code: 'expired_unlanded',
    slot: null,
    ledger,
  });
  return { status: 'failed', signature, transactionId: null, failure: 'expired_unlanded' } as const;
}

/**
 * A submitted swap's outcome from the server's RPC. The finalized point is
 * read first, so a transaction that landed at or below its bound is already
 * finalized when it is looked for. Then the wallet's signature: finalized
 * as an ID (the wallet paid) settles it; processed or confirmed waits.
 * Otherwise the wallet's own finalized transactions since the proposal are
 * searched for one carrying that signature. Not found anywhere: if the
 * finalized height is past the claimed transaction's bound, the status
 * answer came from a node at or past that height's slot, and the search
 * was complete, it can never land; otherwise it stays submitted.
 */
export async function settleSubmitted(
  deps: SettleDeps,
  user: { readonly id: string; readonly wallet: string },
  proposal: StoredSwap,
): Promise<SwapStatusJson> {
  const signature = proposal.signature;
  const bound = proposal.claimed?.lastValidBlockHeight ?? null;
  if (signature === null || bound === null) return STILL(proposal);
  const context = { userId: user.id, wallet: user.wallet, proposal };
  const point = await fromChain(() => deps.chain.finalizedPoint());
  const seen = await fromChain(() => deps.chain.signatureStatus(signature));
  if (seen.state === 'pending') return STILL(proposal);
  if (seen.state === 'finalized') {
    const own = await fromChain(() => deps.chain.finalizedTransaction(signature));
    if (own !== null) return recordLanded(deps, context, own);
  }
  const since = { createdAt: proposal.createdAt, minContextSlot: point.slot };
  const found = await searchWallet(deps.chain, user.wallet, signature, since);
  if (found.kind === 'found') return recordLanded(deps, context, found.transaction);
  if (point.height <= bound || found.kind === 'incomplete') return STILL(proposal);
  if (seen.state === 'not_found' && seen.contextSlot < point.slot) {
    throw new ChainFault(
      new RangeError('The status came from a node behind the finalized height.'),
    );
  }
  return recordNever(deps, user.id, proposal);
}

async function status(
  user: SwapUser,
  proposalId: string,
  deps: SwapServerDeps,
): Promise<SwapResult<SwapStatusJson>> {
  const proposal = await deps.store.findProposal(user.id, proposalId);
  if (proposal === null) return refuse('proposal_not_found');
  if (proposal.status !== 'submitted' || user.wallet === null) {
    return answer(statusOf(proposal, deps.clock()));
  }
  return answer(await settleSubmitted(deps, { id: user.id, wallet: user.wallet }, proposal));
}

/** GET /api/swaps/{id}: where the swap stands, settled from the chain when it has decided. */
export function swapStatus(
  user: SwapUser,
  proposalId: string,
  deps: SwapServerDeps,
): Promise<SwapResult<SwapStatusJson>> {
  return guarded(deps.log, 'status', () => status(user, proposalId, deps));
}
