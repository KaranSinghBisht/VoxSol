import 'server-only';
import { describeError } from '@/observability/error-detail';
import {
  MAX_OPEN_SWAPS,
  type OpenSwapJson,
  type OpenSwapsJson,
  type SwapStatusJson,
} from '../contract';
import type { StoredSwap, SwapServerDeps, SwapUser } from './deps';
import { answer, ChainFault, guarded, refuse, type SwapResult } from './result';
import { settleSubmitted, type SettleDeps } from './status';
import { statusOf } from './stored-swap';

/** At most this many submitted swaps are settled by one GET /api/swaps. */
export const MAX_SETTLED_PER_LIST = 2;

/** One open swap as the list shows it, or null once settled or past its time. */
export function openSwapOf(swap: StoredSwap, now: number): OpenSwapJson | null {
  const { status } = statusOf(swap, now);
  if (status !== 'pending' && status !== 'approved' && status !== 'submitted') return null;
  const submitted = status === 'submitted';
  const { prices } = swap.rebuild;
  return {
    proposalId: swap.id,
    status,
    expiresAt: swap.expiresAt.toISOString(),
    facts: { from: swap.from, to: swap.to, amount: swap.amount.toString() },
    prices: { usdPrices: prices.usdPrices, inrPerUsd: prices.inrPerUsd },
    signature: submitted ? swap.signature : null,
    lastValidBlockHeight: submitted
      ? (swap.claimed?.lastValidBlockHeight.toString() ?? null)
      : null,
  };
}

/**
 * Settles the submitted swaps the chain has decided. One that can't be
 * settled now, for whatever reason, is logged and left for a later read: it
 * never takes the list, which was already read, away from the user.
 */
async function settleListed(
  deps: SettleDeps,
  user: { id: string; wallet: string },
  open: readonly StoredSwap[],
  step: 'open_swaps' | 'swap_plan' | 'agent_status',
): Promise<void> {
  const submitted = open.filter((swap) => swap.status === 'submitted');
  for (const swap of submitted.slice(0, MAX_SETTLED_PER_LIST)) {
    try {
      await settleSubmitted(deps, user, swap);
    } catch (error) {
      const cause: unknown = error instanceof ChainFault ? error.cause : error;
      deps.log('swap.settle_skipped', { step, error: describeError(cause) });
    }
  }
}

/**
 * Whether one of the user's actions is still on its way, for the plan of the
 * next swap. A page asks for a swap's status once its own reading of the
 * chain is conclusive, and nothing follows if that one request is lost. So
 * one the chain has already decided is settled here first, as for a send
 * (features/send/server/open-sends.ts).
 */
export async function stillInFlight(
  deps: SwapServerDeps,
  user: { id: string; wallet: string },
  finalizedHeight: bigint | null,
): Promise<boolean> {
  if (!(await deps.store.actionInFlight(user.id, finalizedHeight))) return false;
  await settleListed(deps, user, await deps.store.openSwaps(user.id), 'swap_plan');
  return deps.store.actionInFlight(user.id, finalizedHeight);
}

/**
 * The same for someone who isn't on the page: they closed it right after
 * approving, and a connected app asks where the swap stands.
 */
export async function settleOpenSwaps(
  deps: SettleDeps,
  user: { id: string; wallet: string },
): Promise<void> {
  await settleListed(deps, user, await deps.store.openSwaps(user.id), 'agent_status');
}

async function openSwaps(user: SwapUser, deps: SwapServerDeps): Promise<SwapResult<OpenSwapsJson>> {
  const open = await deps.store.openSwaps(user.id);
  const now = deps.clock();
  const swaps = open
    .map((swap) => openSwapOf(swap, now))
    .filter((swap) => swap !== null)
    .slice(0, MAX_OPEN_SWAPS);
  if (user.wallet !== null) {
    await settleListed(deps, { id: user.id, wallet: user.wallet }, open, 'open_swaps');
  }
  return answer({ swaps });
}

/**
 * GET /api/swaps: the user's swaps not yet settled, newest first, as read;
 * then each submitted one the chain has decided is settled with its ledger
 * entry (status.ts), at most MAX_SETTLED_PER_LIST a call.
 */
export function listOpenSwaps(
  user: SwapUser,
  deps: SwapServerDeps,
): Promise<SwapResult<OpenSwapsJson>> {
  return guarded(deps.log, 'open_swaps', () => openSwaps(user, deps));
}

const CANCELLED: SwapStatusJson = {
  status: 'cancelled',
  signature: null,
  transactionId: null,
  failure: null,
};

async function cancel(
  user: SwapUser,
  proposalId: string,
  deps: SwapServerDeps,
): Promise<SwapResult<SwapStatusJson>> {
  const proposal = await deps.store.findProposal(user.id, proposalId);
  if (proposal === null) return refuse('proposal_not_found');
  if (proposal.status === 'cancelled') return answer(statusOf(proposal, deps.clock()));
  if (proposal.status !== 'pending') return refuse('not_pending');
  const outcome = await deps.store.cancel(user.id, proposalId);
  if (outcome.outcome === 'cancelled') return answer(CANCELLED);
  return outcome.status === 'cancelled' ? answer(CANCELLED) : refuse('not_pending');
}

/** POST /api/swaps/{id}/cancel: calls off a pending swap; twice answers the same. */
export function cancelSwap(
  user: SwapUser,
  proposalId: string,
  deps: SwapServerDeps,
): Promise<SwapResult<SwapStatusJson>> {
  return guarded(deps.log, 'cancel', () => cancel(user, proposalId, deps));
}
