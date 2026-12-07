import 'server-only';
import type { SendStatusJson } from '../contract';
import type { SendServerDeps, SendUser } from './deps';
import { statusOf } from './proposal-status';
import { answer, guarded, refuse, type SendResult } from './result';

const CANCELLED: SendStatusJson = { status: 'cancelled', signature: null, failure: null };

async function cancel(
  user: SendUser,
  proposalId: string,
  deps: SendServerDeps,
): Promise<SendResult<SendStatusJson>> {
  const proposal = await deps.store.findProposal(user.id, proposalId);
  if (proposal === null) return refuse('proposal_not_found');
  if (proposal.status === 'cancelled') return answer(statusOf(proposal, deps.clock()));
  if (proposal.status !== 'pending') return refuse('not_pending');
  const outcome = await deps.store.cancel(user.id, proposalId);
  if (outcome.outcome === 'cancelled') return answer(CANCELLED);
  return outcome.status === 'cancelled' ? answer(CANCELLED) : refuse('not_pending');
}

/**
 * POST /api/sends/{id}/cancel: calls off a pending send (the user's Cancel,
 * or the browser after it refused the server's transaction, which frees
 * one of the three pending places). Cancelling twice answers the same; a
 * send already approved or submitted can't be cancelled.
 */
export function cancelSend(
  user: SendUser,
  proposalId: string,
  deps: SendServerDeps,
): Promise<SendResult<SendStatusJson>> {
  return guarded(deps.log, 'cancel', () => cancel(user, proposalId, deps));
}
