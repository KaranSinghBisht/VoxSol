import 'server-only';
import {
  beginAgentLink,
  DbError,
  linkAgentRequest,
  type AgentRequestMatch,
  type Tx,
} from '@voxsol/db';

/** The plan named a request that is not this payment, or is no longer waiting. */
export type RequestLinkRefusal =
  'request_gone' | 'request_mismatch' | 'request_answered' | 'request_expired' | 'request_paused';

/**
 * Locks the user's request and requires the plan's typed intent to equal it.
 * A miss returns before any proposal exists, so the plan writes nothing.
 * A pause answers on its own and leaves the ask waiting.
 */
async function claimAgentRequest(
  tx: Tx,
  userId: string,
  requestId: string | undefined,
  match: AgentRequestMatch,
  appPaused: boolean,
): Promise<RequestLinkRefusal | null> {
  if (requestId === undefined) return null;
  const begun = await beginAgentLink(tx, userId, requestId, match, appPaused);
  if (begun === 'ready') return null;
  return refusalOf(begun);
}

function refusalOf(
  begun: 'gone' | 'mismatch' | 'answered' | 'expired' | 'paused',
): RequestLinkRefusal {
  if (begun === 'paused') return 'request_paused';
  if (begun === 'mismatch') return 'request_mismatch';
  if (begun === 'answered') return 'request_answered';
  if (begun === 'expired') return 'request_expired';
  return 'request_gone';
}

/**
 * Points the request at the proposal just created, in the same transaction.
 * If the request moved, throw so that proposal rolls back with it.
 */
async function finishAgentRequest(
  tx: Tx,
  userId: string,
  requestId: string | undefined,
  proposalId: string,
): Promise<void> {
  if (requestId === undefined) return;
  const linked = await linkAgentRequest(tx, userId, requestId, proposalId);
  if (linked === 'gone') throw new DbError('invalid_transition');
}

/** The audit chain's word for it: who asked, and which ask this answers. */
export function askedIntent<T extends { readonly source: 'app' | 'mcp' }>(
  requestId: string | undefined,
  intent: T,
): T & { readonly requestId?: string } {
  return requestId === undefined ? intent : { ...intent, source: 'mcp', requestId };
}

/** What a plan stores, saying that Claude asked for it when it answers an ask. */
export function askedBy<T extends { readonly source: 'app' | 'mcp' }>(
  requestId: string | undefined,
  stored: T,
): T {
  return requestId === undefined ? stored : { ...stored, source: 'mcp' };
}

/**
 * Claims the ask, creates the proposal, then links them. A refusal from the
 * claim is returned. A refusal from create, or a link that is already gone,
 * throws so the caller's own map can answer a limit and roll back anything
 * else, including `invalid_transition`.
 */
export async function withLinkedProposal<T extends { readonly id: string }>(
  tx: Tx,
  userId: string,
  requestId: string | undefined,
  match: AgentRequestMatch,
  create: () => Promise<T>,
  appPaused = false,
): Promise<{ ok: false; reason: RequestLinkRefusal } | { ok: true; created: T }> {
  const claimed = await claimAgentRequest(tx, userId, requestId, match, appPaused);
  if (claimed !== null) return { ok: false, reason: claimed };
  const created = await create();
  await finishAgentRequest(tx, userId, requestId, created.id);
  return { ok: true, created };
}
