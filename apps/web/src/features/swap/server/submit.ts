import 'server-only';
import type { Address } from '@solana/kit';
import {
  JupiterError,
  describeOutcome,
  type ClaimExecution,
  type ExecuteOutcome,
} from '@voxsol/solana/jupiter';
import { finalizedHeightOn } from '@/features/chain/server/finalized-height';
import { describeError } from '@/observability/error-detail';
import { promisedMinimum } from '../bounds';
import type { SwapStatusJson, SwapSubmitRequest } from '../contract';
import type { ClaimOutcome, IssuedSwap, StoredSwap, SwapServerDeps, SwapUser } from './deps';
import { walletFor } from './plan-steps';
import { approvalAudit, type ApprovalAudit } from './records';
import { answer, fromChain, guarded, refuse, type SwapResult } from './result';
import { readSignedSwap, type SignedSwap } from './signed-swap';
import { notOpen, statusOf, wasClaimed } from './stored-swap';

/**
 * Blocks of margin before a transaction's life runs out: closer than this
 * the browser is asked for a fresh quote rather than spend the proposal.
 * The limit is the smaller of Jupiter's stated height, when the order gave
 * one, and the server's own bound (the stored height less the 75 blocks
 * check.ts added). The stored height stays the later figure, so a status
 * read can still prove the swap never landed.
 */
export const BLOCKHASH_MARGIN = 10n;
const STORED_MARGIN = 75n;

/** The height submit must stay 10 blocks inside: the tighter of the two bounds. */
function liveLimit(match: IssuedSwap): bigint {
  const serverBound = match.lastValidBlockHeight - STORED_MARGIN;
  const stated = match.quoteLastValidBlockHeight;
  if (stated === undefined || stated === null || stated > serverBound) return serverBound;
  return stated;
}

/** The issued transaction the signed one is, while its life has time left on the server's RPC. */
async function issuedFor(
  deps: SwapServerDeps,
  userId: string,
  proposalId: string,
  signed: SignedSwap,
): Promise<IssuedSwap | 'transaction_mismatch' | 'blockhash_expired'> {
  const issued = await deps.store.issuedTransactions(userId, proposalId);
  const match = issued.find((each) => each.messageHash === signed.messageHash);
  if (match === undefined) return 'transaction_mismatch';
  const height = await fromChain(() => deps.chain.blockHeight('confirmed'));
  return height + BLOCKHASH_MARGIN >= liveLimit(match) ? 'blockhash_expired' : match;
}

const SUBMITTED = (signature: string, transactionId: string | null): SwapStatusJson => ({
  status: 'submitted',
  signature,
  transactionId,
  failure: null,
});

/** A claim that didn't go to this caller, as the route answers it. */
function lostClaim(claim: Exclude<ClaimOutcome, { outcome: 'claimed' }>, now: number) {
  if (claim.outcome === 'already_claimed') return answer(statusOf(claim.proposal, now));
  if (claim.outcome === 'expired') return refuse('expired');
  if (claim.outcome === 'in_flight') return refuse('action_in_flight');
  return refuse('not_pending');
}

/** The client's refusals of a signed transaction that isn't exactly the order's, signed by the taker. */
const MISMATCHES: ReadonlySet<string> = new Set([
  'transaction_mismatch',
  'not_signed',
  'transaction_unreadable',
]);

interface Execution {
  readonly outcome: ExecuteOutcome | 'not_sent';
  readonly claim: ClaimOutcome | null;
  /** Nothing was sent because the signed transaction isn't the order's (the claim never ran). */
  readonly mismatch: boolean;
}

/**
 * Jupiter's /execute, with the database's claim as the client's shared
 * claim: the client checks the signed message first, then the claim runs
 * (the approval and signature entries in its transaction), and only a
 * caller that won it posts. The order is rebuilt from what was stored: the
 * request ID of the issued transaction whose message the signed one is.
 */
async function execute(
  deps: SwapServerDeps,
  context: { userId: string; wallet: Address; proposal: StoredSwap },
  signed: SignedSwap,
  issued: IssuedSwap,
  approval: ApprovalAudit,
  finalizedHeight: bigint | null,
): Promise<Execution> {
  let claimed: ClaimOutcome | null = null;
  const record = {
    finalizedHeight,
    signature: signed.signature,
    claimed: { messageHash: issued.messageHash, lastValidBlockHeight: issued.lastValidBlockHeight },
    approval,
  };
  const claim: ClaimExecution = async () => {
    claimed = await deps.store.claim(context.userId, context.proposal.id, record);
    return claimed.outcome === 'claimed' ? 'claimed' : 'already_claimed';
  };
  const expiry = { lastValidBlockHeight: null, expiresAtMs: null, receivedAtMs: deps.clock() };
  const facts = { requestId: issued.orderRequestId, taker: context.wallet, expiry };
  try {
    const order = { facts, transaction: signed.wire };
    const outcome = await deps.jupiter.execute({ order, signedTransaction: signed.wire, claim });
    return { outcome, claim: claimed, mismatch: false };
  } catch (error) {
    // Thrown only before anything is sent (the client's own words in its README).
    const code = error instanceof JupiterError ? error.code : describeError(error);
    deps.log('swap.execute_not_sent', { code });
    return { outcome: 'not_sent', claim: claimed, mismatch: MISMATCHES.has(code) };
  }
}

/** What the winning claim's caller answers: submitted, with the transaction's ID when Jupiter named one. */
function afterExecute(
  deps: SwapServerDeps,
  signed: SignedSwap,
  outcome: ExecuteOutcome | 'not_sent',
) {
  if (outcome === 'not_sent') return answer(SUBMITTED(signed.signature, null));
  deps.log('swap.executed', { outcome: describeOutcome(outcome) });
  const id = outcome.kind === 'landed' ? outcome.signature : outcome.lookup.transactionId;
  return answer(SUBMITTED(signed.signature, id));
}

/**
 * The claim never ran: the signed transaction wasn't the order's, the
 * shared claim failed, or this instance's own memory says another call
 * already handed the order over (then the proposal is reported as it is).
 */
async function unclaimed(
  deps: SwapServerDeps,
  userId: string,
  proposalId: string,
  run: Execution,
): Promise<SwapResult<SwapStatusJson>> {
  if (run.mismatch) return refuse('transaction_mismatch');
  const handedOver =
    run.outcome !== 'not_sent' &&
    run.outcome.kind === 'unknown' &&
    run.outcome.reason === 'already_claimed';
  const now = handedOver ? await deps.store.findProposal(userId, proposalId) : null;
  return now === null ? refuse('unavailable') : answer(statusOf(now, deps.clock()));
}

async function submit(
  user: SwapUser,
  proposalId: string,
  request: SwapSubmitRequest,
  deps: SwapServerDeps,
): Promise<SwapResult<SwapStatusJson>> {
  const owner = walletFor(user, null);
  if (!owner.ok) return refuse(owner.error);
  const proposal = await deps.store.findProposal(user.id, proposalId);
  if (proposal === null) return refuse('proposal_not_found');
  if (wasClaimed(proposal)) return answer(statusOf(proposal, deps.clock()));
  const closed = proposal.status === 'approved' ? null : notOpen(proposal, deps.clock());
  if (closed !== null) return refuse(closed);
  const signed = await readSignedSwap(request.transaction, owner.wallet);
  if (!signed.ok) return refuse(signed.error);
  // Read before the life check: the read can take seconds, and the chain moves while it does.
  const finalizedHeight = await finalizedHeightOn(deps.chain, deps.log, 'swap_submit');
  const issued = await issuedFor(deps, user.id, proposalId, signed.value);
  if (typeof issued === 'string') return refuse(issued);
  const approved =
    request.minOutputAmount === undefined
      ? promisedMinimum(proposal, issued.minOutput)
      : BigInt(request.minOutputAmount);
  const approval = approvalAudit(proposal, issued, approved);
  if (approval === null) return refuse('check_refused');
  const context = { userId: user.id, wallet: owner.wallet, proposal };
  const run = await execute(deps, context, signed.value, issued, approval, finalizedHeight);
  if (run.claim === null) return unclaimed(deps, user.id, proposalId, run);
  if (run.claim.outcome !== 'claimed') return lostClaim(run.claim, deps.clock());
  return afterExecute(deps, signed.value, run.outcome);
}

/**
 * POST /api/swaps/{id}/submit: the signed transaction. The server checks
 * the wallet signed it, validly, and that it is exactly one this server
 * issued for this proposal (by its message hash) with time left; then
 * Jupiter's /execute runs with the database's claim as its shared claim, so
 * exactly one caller ever hands it over. Whatever /execute answers, or if
 * it never answers, the swap stays submitted: only the chain settles it
 * (status.ts), and the browser follows its own signature on its own RPC.
 */
export function submitSwap(
  user: SwapUser,
  proposalId: string,
  request: SwapSubmitRequest,
  deps: SwapServerDeps,
): Promise<SwapResult<SwapStatusJson>> {
  return guarded(deps.log, 'submit', () => submit(user, proposalId, request, deps));
}
