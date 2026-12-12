import 'server-only';
import type { FinalizedTransaction } from '@/features/chain/swap-reads';
import { markBalanceRefresh } from '@/features/portfolio/server/balance-refresh';
import type { SwapStatusJson } from '../contract';
import { feePaidBy, legsOf, transactionIdOf } from '../landed';
import type { IssuedSwap, StoredSwap, SwapServerDeps, SwapSettlement, SwapUser } from './deps';
import { approvedLegs, swapLedgerEntry } from './records';
import { answer, guarded, refuse, type SwapResult } from './result';
import {
  settleBySearch,
  settleByStatus,
  type SettleContext,
  type SettleDeps,
} from './settle-by-search';
import { statusOf } from './stored-swap';

export type { SettleDeps } from './settle-by-search';

const STILL = (proposal: StoredSwap): SwapStatusJson => ({
  status: 'submitted',
  signature: proposal.signature,
  transactionId: null,
  failure: null,
});

/** The issued transaction the claim took, from the store. */
async function claimedOf(deps: SettleDeps, userId: string, proposal: StoredSwap) {
  const issued = await deps.store.issuedTransactions(userId, proposal.id);
  return issued.find((each) => each.messageHash === proposal.claimed?.messageHash) ?? null;
}

async function settle(deps: SettleDeps, context: SettleContext, settlement: SwapSettlement) {
  await deps.store.settle(context.userId, context.proposal.id, settlement);
}

/** A landed transaction: finalized with its legs read back, or failed with the fee it paid. */
async function recordLanded(
  deps: SettleDeps,
  context: SettleContext,
  claimed: IssuedSwap | null,
  transaction: FinalizedTransaction,
): Promise<SwapStatusJson> {
  const { wallet, proposal } = context;
  const id = transactionIdOf(transaction) ?? context.signature;
  const read = legsOf(transaction, wallet, proposal.from, proposal.to);
  const failed = transaction.meta.err !== null;
  const feePaid = feePaidBy(transaction, wallet);
  const minimum = claimed?.minOutput ?? proposal.minOutput;
  const legs = failed || read === null ? approvedLegs(proposal, minimum, feePaid) : read;
  if (!failed && read === null) deps.log('swap.legs_unreadable', { step: 'settle' });
  const status = failed ? 'failed' : 'finalized';
  const ledger = swapLedgerEntry(proposal, { signature: id, status, slot: transaction.slot, legs });
  await settle(
    deps,
    context,
    failed
      ? { status: 'failed', code: 'transaction_failed', slot: transaction.slot, ledger }
      : { status: 'finalized', slot: transaction.slot, ledger },
  );
  rememberFinal(wallet, status);
  return {
    status,
    signature: proposal.signature,
    transactionId: id,
    failure: failed ? 'transaction_failed' : null,
  };
}

/** Finalized by status, but the transaction itself unreadable: the approved legs and the fee planned. */
async function recordUnread(
  deps: SettleDeps,
  context: SettleContext,
  claimed: IssuedSwap | null,
  landed: { readonly slot: bigint; readonly failed: boolean },
): Promise<SwapStatusJson> {
  const { proposal, signature } = context;
  deps.log('swap.legs_unreadable', { step: 'settle_by_status' });
  const legs = approvedLegs(
    proposal,
    claimed?.minOutput ?? proposal.minOutput,
    claimed?.networkFee ?? 0n,
  );
  const status = landed.failed ? 'failed' : 'finalized';
  const ledger = swapLedgerEntry(proposal, { signature, status, slot: landed.slot, legs });
  await settle(
    deps,
    context,
    landed.failed
      ? { status: 'failed', code: 'transaction_failed', slot: landed.slot, ledger }
      : { status: 'finalized', slot: landed.slot, ledger },
  );
  rememberFinal(context.wallet, status);
  const failure = landed.failed ? 'transaction_failed' : null;
  return { status, signature, transactionId: signature, failure };
}

/** A final swap, and only a final one, drops this instance's cached balances for the wallet. */
function rememberFinal(wallet: string, status: 'finalized' | 'failed'): void {
  if (status === 'finalized') markBalanceRefresh(wallet);
}

/** Proven never to have landed and never to be able to: failed, nothing swapped, no fee paid. */
async function recordNever(deps: SettleDeps, context: SettleContext, claimed: IssuedSwap | null) {
  const { proposal, signature } = context;
  const legs = approvedLegs(proposal, claimed?.minOutput ?? proposal.minOutput, 0n);
  const ledger = swapLedgerEntry(proposal, { signature, status: 'failed', slot: null, legs });
  await settle(deps, context, { status: 'failed', code: 'expired_unlanded', slot: null, ledger });
  return { status: 'failed', signature, transactionId: null, failure: 'expired_unlanded' } as const;
}

/**
 * A submitted swap's outcome from the server's RPC, by who paid its fee
 * (the claimed transaction's simulated network fee: above 0 only when the
 * wallet pays). The wallet paid: its signature is the ID, and the status
 * alone decides, as for sends, with no search a stranger's transfers could
 * stall. Someone else paid: the wallet's own transactions are searched,
 * only inside the window it could have landed in, from where the last run
 * stopped (settle-by-search.ts). Until a proof, it stays submitted; once
 * past its bound it no longer blocks the user's next action
 * (@voxsol/db actionInFlight), while the search goes on for the ledger.
 */
export async function settleSubmitted(
  deps: SettleDeps,
  user: { readonly id: string; readonly wallet: string },
  proposal: StoredSwap,
): Promise<SwapStatusJson> {
  const signature = proposal.signature;
  const bound = proposal.claimed?.lastValidBlockHeight ?? null;
  if (signature === null || bound === null) return STILL(proposal);
  const context = { userId: user.id, wallet: user.wallet, proposal, signature, bound };
  const claimed = await claimedOf(deps, user.id, proposal);
  const walletPays = claimed !== null && claimed.networkFee > 0n;
  const outcome = walletPays
    ? await settleByStatus(deps, context)
    : await settleBySearch(deps, context);
  if (outcome.kind === 'found') return recordLanded(deps, context, claimed, outcome.transaction);
  if (outcome.kind === 'landed_unread') return recordUnread(deps, context, claimed, outcome);
  if (outcome.kind === 'never') return recordNever(deps, context, claimed);
  return STILL(proposal);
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
