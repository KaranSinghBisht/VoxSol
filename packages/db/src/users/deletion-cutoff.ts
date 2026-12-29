import * as z from 'zod';
import { appendAudit } from '../audit/audit-log.ts';
import type { Tx } from '../client.ts';
import { lockGrant, revokeLocked } from '../oauth/oauth-rows.ts';
import { parseRow, RowId } from '../schemas.ts';

const IdRow = z.object({ id: RowId });
const MovedRequest = z.object({ id: RowId, kind: z.enum(['swap', 'send']) });

/**
 * Ends what was waiting when the user asked to delete the account.
 * Approved and submitted proposals stay, so a payment already in flight can finish.
 * Nothing here is restored if the user later keeps the account.
 */
export async function cutOffAccount(tx: Tx, userId: string): Promise<void> {
  await revokeLiveGrants(tx, userId);
  await takeOpenRequests(tx, userId);
  await cancelPendingProposals(tx, userId);
  await cancelPendingAgentRequests(tx, userId);
}

/** Live grants are revoked as the user, with the same audit a disconnect writes. */
async function revokeLiveGrants(tx: Tx, userId: string): Promise<void> {
  const rows = await tx<{ id: string }[]>`
    select id from voxsol.oauth_grants
    where user_id = ${userId}::uuid
      and revoked_by is null
      and expires_at > voxsol.clock()
  `;
  for (const row of rows) {
    const locked = await lockGrant(tx, row.id);
    if (locked !== null && locked.live) await revokeLocked(tx, locked, 'user');
  }
}

/** A request nobody has decided yet cannot be approved after the ask. */
async function takeOpenRequests(tx: Tx, userId: string): Promise<void> {
  await tx`
    update voxsol.oauth_requests set taken = true
    where user_id = ${userId}::uuid and not taken
  `;
}

/** Pending proposals only. One already approved can still be submitted and land. */
async function cancelPendingProposals(tx: Tx, userId: string): Promise<void> {
  const rows = await tx`
    update voxsol.proposals
    set status = 'cancelled', failure_code = null
    where user_id = ${userId}::uuid and status = 'pending'
    returning id
  `;
  for (const row of rows) {
    await appendAudit(tx, userId, {
      kind: 'outcome',
      proposalId: parseRow(IdRow, row).id,
      data: { status: 'cancelled', slot: null, code: null },
    });
  }
}

/**
 * Asks nobody has acted on. An opened one follows its proposal, which is
 * handled above, and one the allowance has claimed is a payment that may
 * already be out, so it is left to finish. The database refuses to cancel
 * either, and one refusal here would undo the whole request to delete.
 */
async function cancelPendingAgentRequests(tx: Tx, userId: string): Promise<void> {
  const rows = await tx`
    update voxsol.agent_requests set status = 'cancelled'
    where user_id = ${userId}::uuid and status = 'pending' and proposal_id is null
      and allowance_signature is null and allowance_paid_at is null
    returning id, kind
  `;
  for (const row of rows) {
    const moved = parseRow(MovedRequest, row);
    await appendAudit(tx, userId, {
      kind: 'agent_cancelled',
      proposalId: null,
      data: { requestId: moved.id, requestKind: moved.kind, by: 'user' },
    });
  }
}
