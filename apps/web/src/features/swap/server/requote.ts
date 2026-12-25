import 'server-only';
import { simulationAudit } from '@/features/send/server/records';
import type { RequoteResponseJson } from '../contract';
import { checkedOrder } from './checked-order';
import type { SwapServerDeps, SwapUser } from './deps';
import { screenWallet, walletFor } from './plan-steps';
import { answer, guarded, refuse, type SwapResult } from './result';
import { notOpen } from './stored-swap';

/** How many transactions one swap may be issued, as for a send: the database enforces 20. */
export const MAX_ISSUED_PER_SWAP = 20;

async function requote(
  user: SwapUser,
  proposalId: string,
  deps: SwapServerDeps,
): Promise<SwapResult<RequoteResponseJson>> {
  const owner = walletFor(user, null);
  if (!owner.ok) return refuse(owner.error);
  const proposal = await deps.store.findProposal(user.id, proposalId);
  if (proposal === null) return refuse('proposal_not_found');
  const closed = notOpen(proposal, deps.clock());
  if (closed !== null) return refuse(closed);
  const issued = await deps.store.issuedTransactions(user.id, proposalId);
  if (issued.length >= MAX_ISSUED_PER_SWAP) return refuse('reissue_limit');
  const screened = await screenWallet(deps, owner.wallet);
  if (screened !== null) return refuse(screened);
  const { from, to, amount } = proposal;
  const spec = { wallet: owner.wallet, from, to, amount };
  const checked = await checkedOrder(deps, spec);
  if (!checked.ok) return { ok: false, body: checked.body };
  const { order, issued: record, observed, facts } = checked.value;
  const audit = simulationAudit(observed, record.messageHash);
  const recorded = await deps.store.recordRequote(user.id, proposalId, record, audit);
  if (recorded !== 'recorded') return refuse(recorded);
  return answer({
    transaction: order.transaction,
    lastValidBlockHeight: record.lastValidBlockHeight.toString(),
    facts,
  });
}

/**
 * POST /api/swaps/{id}/transaction: a fresh quote for the same swap, under
 * the re-quote rule (packages/solana/src/jupiter/README.md): the proposal's own pair and exact
 * input, never the request's (it has no body); the wallet screened again;
 * the order held to the same rules as at plan (asked for once more if need
 * be), checked on the server and recorded as issued with its own minimum. Only while pending and inside
 * the 10 minutes. The browser checks it from scratch and asks for a new tap
 * when it is worse than what the user saw. The server never decides that:
 * it records each quote's minimum, and the claim records the one signed.
 */
export function requoteSwap(
  user: SwapUser,
  proposalId: string,
  deps: SwapServerDeps,
): Promise<SwapResult<RequoteResponseJson>> {
  return guarded(deps.log, 'requote', () => requote(user, proposalId, deps));
}
