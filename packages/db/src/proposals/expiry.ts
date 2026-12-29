import * as z from 'zod';
import type { Tx } from '../client.ts';
import { appendAudit } from '../audit/audit-log.ts';
import { parseRow, RowId, UserId } from '../schemas.ts';

/** How many overdue proposals one housekeeping run expires: the next run takes the rest. */
export const EXPIRED_PER_RUN = 500;

/** How many of one user's overdue proposals are expired before a new one is made. */
export const EXPIRED_PER_USER = 100;

const ExpiredRow = z.object({ id: RowId, user_id: UserId });

/**
 * Marks overdue pending proposals expired (every user's, or one user's when
 * `userId` is given), at most `limit`, the longest overdue first, each with
 * its `outcome` entry in the user's audit chain, all inside `tx`, so the
 * expiry and its record land together or neither does. A row another
 * transaction holds (a claim at that very moment) is skipped and left for
 * that transaction to decide; the database's clock says what is overdue.
 */
export async function expireOverdueIn(
  tx: Tx,
  userId: string | null,
  limit: number,
): Promise<number> {
  // Materialized, so the limit is applied once: a subquery under IN may be run again.
  const rows = await tx`
    with picked as materialized (
      select id from voxsol.proposals
      where status = 'pending' and expires_at <= voxsol.clock()
        and (${userId}::uuid is null or user_id = ${userId}::uuid)
      order by expires_at, id
      limit ${limit}
      for update skip locked
    )
    update voxsol.proposals p set status = 'expired'
    from picked
    where p.id = picked.id and p.status = 'pending'
    returning p.id, p.user_id
  `;
  for (const row of rows) {
    const expired = parseRow(ExpiredRow, row);
    await appendAudit(tx, expired.user_id, {
      kind: 'outcome',
      proposalId: expired.id,
      data: { status: 'expired', slot: null, code: null },
    });
  }
  return rows.length;
}
