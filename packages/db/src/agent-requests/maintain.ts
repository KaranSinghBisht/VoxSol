import * as z from 'zod';
import type { Queryable, Tx } from '../client.ts';
import { appendAudit } from '../audit/audit-log.ts';
import { guard } from '../errors.ts';
import { parseRow, RowId, UserId } from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import { AGENT_KINDS } from './input.ts';

/** How many overdue requests one housekeeping run expires. */
export const AGENT_EXPIRED_PER_RUN = 500;

const ExpiredRow = z.object({ id: RowId, user_id: UserId, kind: z.enum(AGENT_KINDS) });

/**
 * Marks overdue unlinked pending requests expired, each with its audit
 * entry in the same transaction. A linked row is the user's proposal and is
 * left pending. A row another transaction holds is skipped. The database
 * clock says what is overdue. `userId` null expires every user's, up to `limit`.
 */
export async function expireAgentRequestsIn(
  tx: Tx,
  userId: string | null,
  limit: number,
): Promise<number> {
  const rows = await tx`
    with picked as materialized (
      select id from voxsol.agent_requests
      where status = 'pending' and proposal_id is null and expires_at <= voxsol.clock()
        and allowance_signature is null and allowance_paid_at is null
        and (${userId}::uuid is null or user_id = ${userId}::uuid)
      order by expires_at, id
      limit ${limit}
      for update skip locked
    )
    update voxsol.agent_requests r set status = 'expired'
    from picked
    where r.id = picked.id and r.status = 'pending' and r.proposal_id is null
      and r.allowance_signature is null and r.allowance_paid_at is null
    returning r.id, r.user_id, r.kind
  `;
  for (const row of rows) {
    const expired = parseRow(ExpiredRow, row);
    await appendAudit(tx, expired.user_id, {
      kind: 'agent_expired',
      proposalId: null,
      data: { requestId: expired.id, requestKind: expired.kind },
    });
  }
  return rows.length;
}

/** Every user's overdue requests, for housekeeping. At most AGENT_EXPIRED_PER_RUN. */
export async function expireAllAgentRequests(db: Queryable): Promise<number> {
  return guard(() =>
    inTransaction(db, (tx) => expireAgentRequestsIn(tx, null, AGENT_EXPIRED_PER_RUN)),
  );
}

/** Deletes decided or linked requests older than 30 days. Never an unlinked pending one. */
export async function pruneAgentRequests(db: Queryable): Promise<number> {
  return guard(async () => {
    const rows = await db`select voxsol.prune_agent_requests() as pruned`;
    return Number(parseRow(z.object({ pruned: z.string() }), rows[0]).pruned);
  });
}
