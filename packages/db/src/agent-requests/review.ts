import * as z from 'zod';
import type { Queryable, Tx } from '../client.ts';
import { appendAudit } from '../audit/audit-log.ts';
import { guard } from '../errors.ts';
import { Base58Signature, parseInput, parseRow, RowId, UserId } from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import { AGENT_STATUSES, AgentRequestMatch } from './input.ts';
import { LinkableRow, MovedRow } from './rows.ts';

/**
 * Declines this user's pending, unlinked, unexpired request. Anything else
 * is `gone`: no row changes, and the caller cannot tell which case it was.
 */
export async function declineAgentRequest(
  db: Queryable,
  userId: string,
  requestId: string,
): Promise<'declined' | 'gone'> {
  const id = parseInput(UserId, userId);
  const request = parseInput(RowId, requestId);
  return guard(() =>
    inTransaction(db, async (tx) => {
      const rows = await tx`
        update voxsol.agent_requests set status = 'declined'
        where id = ${request} and user_id = ${id} and status = 'pending'
          and proposal_id is null and allowance_signature is null
          and allowance_paid_at is null and expires_at > voxsol.clock()
        returning id, kind
      `;
      if (rows[0] === undefined) return 'gone';
      const moved = parseRow(MovedRow, rows[0]);
      await appendAudit(tx, id, {
        kind: 'agent_declined',
        proposalId: null,
        data: { requestId: moved.id, requestKind: moved.kind, by: 'user' },
      });
      return 'declined';
    }),
  );
}

const HeldCancel = z.object({
  status: z.enum(AGENT_STATUSES),
  proposal_id: RowId.nullable(),
  allowance_signature: Base58Signature.nullable(),
  allowance_paid_at: z.date().nullable(),
  in_time: z.boolean(),
});

function alreadyOpened(held: z.output<typeof HeldCancel>): boolean {
  return (
    held.status === 'pending' &&
    (held.proposal_id !== null ||
      held.allowance_signature !== null ||
      held.allowance_paid_at !== null)
  );
}

/** `cancelled` wrote the row. `too_late` means the user has opened it. Anything else is `not_waiting`. */
export type CancelResult = 'cancelled' | 'too_late' | 'not_waiting';

/**
 * The connection that made a request cancels it, while it is waiting. Once
 * the user has opened it, it is theirs and this changes nothing
 * (`too_late`). Not this user's, not this connection's, or no longer
 * waiting, is `not_waiting`. The row is locked before the decision, then
 * the audit chain.
 */
export async function cancelAgentRequest(
  db: Queryable,
  userId: string,
  grantId: string,
  requestId: string,
): Promise<CancelResult> {
  const id = parseInput(UserId, userId);
  const grant = parseInput(RowId, grantId);
  const request = parseInput(RowId, requestId);
  return guard(() =>
    inTransaction(db, async (tx) => {
      const found = await tx`
        select status, proposal_id, allowance_signature, allowance_paid_at,
          expires_at > voxsol.clock() as in_time
        from voxsol.agent_requests
        where id = ${request} and user_id = ${id} and grant_id = ${grant}
        for update
      `;
      if (found[0] === undefined) return 'not_waiting';
      const held = parseRow(HeldCancel, found[0]);
      if (alreadyOpened(held)) return 'too_late';
      if (held.status !== 'pending' || !held.in_time) return 'not_waiting';
      const rows = await tx`
        update voxsol.agent_requests set status = 'cancelled'
        where id = ${request} and user_id = ${id}
        returning id, kind
      `;
      const moved = parseRow(MovedRow, rows[0]);
      await appendAudit(tx, id, {
        kind: 'agent_cancelled',
        proposalId: null,
        data: { requestId: moved.id, requestKind: moved.kind, by: 'client' },
      });
      return 'cancelled';
    }),
  );
}

function sameAsk(row: z.output<typeof LinkableRow>, match: AgentRequestMatch): boolean {
  if (row.kind !== match.kind || row.amount !== match.amount || row.unit !== match.unit) {
    return false;
  }
  if (match.kind === 'swap') return row.from_symbol === match.from && row.to_symbol === match.to;
  return row.token_symbol === match.token && row.contact_id === match.contactId;
}

/**
 * Locks this user's request until `tx` ends. `ready` means a proposal of
 * `match` may link to it. `answered` means a proposal already did.
 * `expired` means it ran out. `gone` means it is not waiting, or the
 * connection that made it has been cut off. `mismatch` means it is waiting
 * for a different intent, and this leaves it unlinked. `appPaused` returns
 * `paused` before any row is read, so the ask stays waiting and linkable
 * later. Two reviews take turns on `for update`, so the second sees the
 * first's link.
 */
export async function beginAgentLink(
  tx: Tx,
  userId: string,
  requestId: string,
  match: AgentRequestMatch,
  appPaused = false,
): Promise<'ready' | 'gone' | 'mismatch' | 'answered' | 'expired' | 'paused'> {
  const id = parseInput(UserId, userId);
  const request = parseInput(RowId, requestId);
  const expected = parseInput(AgentRequestMatch, match);
  if (appPaused) return 'paused';
  return guard(async () => {
    const rows = await tx`
      select r.*, r.expires_at > voxsol.clock() as in_time, (
        r.status = 'pending' and r.proposal_id is null and r.expires_at > voxsol.clock()
        and r.allowance_signature is null and r.allowance_paid_at is null
        and exists (
          select 1 from voxsol.oauth_grants g
          where g.id = r.grant_id and (g.revoked_by is null or g.revoked_by = 'replaced')
        )
      ) as open
      from voxsol.agent_requests r
      where r.id = ${request} and r.user_id = ${id}
      for update of r
    `;
    if (rows[0] === undefined) return 'gone';
    const row = parseRow(LinkableRow, rows[0]);
    if (!row.open) return closedLink(row);
    return sameAsk(row, expected) ? 'ready' : 'mismatch';
  });
}

/** Why a request that is not still waiting cannot be linked. */
function closedLink(row: z.output<typeof LinkableRow>): 'answered' | 'expired' | 'gone' {
  // Claimed by a payment from the allowance counts as answered: paying it again would pay twice.
  const paid = row.allowance_signature !== null || row.allowance_paid_at !== null;
  if (row.proposal_id !== null || paid) return 'answered';
  if (row.status === 'expired' || (row.status === 'pending' && !row.in_time)) return 'expired';
  return 'gone';
}

/**
 * Sets proposal_id once, while the row is still pending and unexpired.
 * Call it in the same transaction as beginAgentLink, after the proposal
 * exists. Zero rows is `gone`.
 */
export async function linkAgentRequest(
  tx: Tx,
  userId: string,
  requestId: string,
  proposalId: string,
): Promise<'linked' | 'gone'> {
  const id = parseInput(UserId, userId);
  const request = parseInput(RowId, requestId);
  const proposal = parseInput(RowId, proposalId);
  return guard(async () => {
    const rows = await tx`
      update voxsol.agent_requests set proposal_id = ${proposal}
      where id = ${request} and user_id = ${id}
        and status = 'pending' and proposal_id is null
        and allowance_signature is null and allowance_paid_at is null
        and expires_at > voxsol.clock()
      returning id
    `;
    return rows.length === 0 ? 'gone' : 'linked';
  });
}
