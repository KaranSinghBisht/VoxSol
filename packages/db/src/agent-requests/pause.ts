import * as z from 'zod';
import type { Queryable, Tx } from '../client.ts';
import { appendAudit } from '../audit/audit-log.ts';
import { guard } from '../errors.ts';
import { parseInput, parseRow, UserId } from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import { PAUSE_SETTERS } from './input.ts';
import { MovedRow } from './rows.ts';

type Setter = (typeof PAUSE_SETTERS)[number];

/** The user's ask lock, the same key the insert trigger takes. */
async function lockAsks(tx: Tx, userId: string): Promise<void> {
  await tx`
    select pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('voxsol.agent_requests:' || ${userId}::text, 0)
    )
  `;
}

/**
 * Cancels this user's waiting requests: not linked, and not yet overdue
 * (housekeeping marks those expired, which is what they are). The row update
 * happens before any audit entry: a review holds the request row and then
 * the audit chain, so taking the chain lock first deadlocks with it.
 */
async function cancelUnlinked(tx: Tx, userId: string): Promise<z.output<typeof MovedRow>[]> {
  const rows = await tx`
    update voxsol.agent_requests set status = 'cancelled'
    where user_id = ${userId} and status = 'pending' and proposal_id is null
      and allowance_signature is null and allowance_paid_at is null
      and expires_at > voxsol.clock()
    returning id, kind
  `;
  return rows.map((row) => parseRow(MovedRow, row));
}

async function pauseIn(tx: Tx, userId: string, by: Setter): Promise<void> {
  await lockAsks(tx, userId);
  const inserted = await tx`
    insert into voxsol.agent_pauses (user_id, set_by) values (${userId}, ${by})
    on conflict (user_id) do nothing
    returning user_id
  `;
  const cancelled = await cancelUnlinked(tx, userId);
  if (inserted.length > 0) {
    await appendAudit(tx, userId, { kind: 'agent_pause', proposalId: null, data: { by } });
  }
  for (const moved of cancelled) {
    await appendAudit(tx, userId, {
      kind: 'agent_cancelled',
      proposalId: null,
      data: { requestId: moved.id, requestKind: moved.kind, by },
    });
  }
}

/**
 * Pauses this user's requests and cancels every unlinked pending one, with
 * the pause and each cancel in the same transaction. A request the user has
 * opened is left for them. A pause that is already there is left as it was
 * (set_by does not change) and is not audited again.
 */
export async function pauseAgentRequests(db: Queryable, userId: string, by: Setter): Promise<void> {
  const id = parseInput(UserId, userId);
  const actor = parseInput(z.enum(PAUSE_SETTERS), by);
  await guard(() => inTransaction(db, (tx) => pauseIn(tx, id, actor)));
}

/**
 * Lifts this user's pause. Only the app calls this: no tool does. Already
 * not paused is false, and nothing is written. The delete and the audit
 * entry commit together.
 */
export async function resumeAgentRequests(db: Queryable, userId: string): Promise<boolean> {
  const id = parseInput(UserId, userId);
  return guard(() =>
    inTransaction(db, async (tx) => {
      const rows = await tx`select voxsol.lift_agent_pause(${id}::uuid) as lifted`;
      const lifted = parseRow(z.object({ lifted: z.boolean() }), rows[0]).lifted;
      if (!lifted) return false;
      await appendAudit(tx, id, { kind: 'agent_resume', proposalId: null, data: { by: 'user' } });
      return true;
    }),
  );
}

/** Who paused this user, or null when requests are not paused by them. */
export async function readAgentPause(db: Queryable, userId: string): Promise<Setter | null> {
  const id = parseInput(UserId, userId);
  return guard(async () => {
    const rows = await db`select set_by from voxsol.agent_pauses where user_id = ${id}`;
    if (rows[0] === undefined) return null;
    return parseRow(z.object({ set_by: z.enum(PAUSE_SETTERS) }), rows[0]).set_by;
  });
}
