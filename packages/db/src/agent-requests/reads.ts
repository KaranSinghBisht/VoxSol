import type { Queryable } from '../client.ts';
import { guard } from '../errors.ts';
import { parseInput, parseRow, RowId, UserId } from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import { readAgentPause } from './pause.ts';
import { GrantRequestRow, InboxRow, type GrantRequest, type InboxRequest } from './rows.ts';

/**
 * Requests waiting for the user, newest last: not started, not overdue, and
 * made by a connection that is still there (or that a newer one to the same
 * app replaced). A send includes the contact's name and address as stored,
 * for the app to check against the book it already verified. This is not a
 * model tool.
 */
export async function listInboxRequests(db: Queryable, userId: string): Promise<InboxRequest[]> {
  const id = parseInput(UserId, userId);
  return guard(async () => {
    const rows = await db`
      select r.id, r.kind, r.from_symbol, r.to_symbol, r.token_symbol, r.amount, r.unit,
        r.contact_id, c.name as contact_name, c.address as contact_address,
        r.client_name, r.created_at, r.expires_at,
        floor(extract(epoch from (r.expires_at - voxsol.clock())))::int as seconds_left
      from voxsol.agent_requests r
      left join voxsol.contacts c on c.id = r.contact_id and c.user_id = r.user_id
      where r.user_id = ${id} and r.status = 'pending' and r.proposal_id is null
        and r.expires_at > voxsol.clock()
        and exists (
          select 1 from voxsol.oauth_grants g
          where g.id = r.grant_id and (g.revoked_by is null or g.revoked_by = 'replaced')
        )
      order by r.created_at, r.id
    `;
    return rows.map((row) => parseRow(InboxRow, row));
  });
}

/** The last 10 requests of this user and this grant. No other grant, and no contact name. */
export async function listGrantAgentRequests(
  db: Queryable,
  userId: string,
  grantId: string,
): Promise<GrantRequest[]> {
  const id = parseInput(UserId, userId);
  const grant = parseInput(RowId, grantId);
  return guard(async () => {
    const rows = await db`
      select r.id, r.kind, r.from_symbol, r.to_symbol, r.token_symbol, r.amount, r.unit,
        case
          when r.status = 'pending' and r.proposal_id is null and r.expires_at <= voxsol.clock()
            then 'expired'
          else r.status
        end as status,
        case
          when r.status = 'pending' and r.proposal_id is null and r.expires_at > voxsol.clock()
            then floor(extract(epoch from (r.expires_at - voxsol.clock())))::int
          else null
        end as seconds_left,
        right(c.address, 4) as contact_ending,
        case
          when p.status = 'pending' and p.expires_at <= voxsol.clock() then 'expired'
          else p.status
        end as proposal_status
      from voxsol.agent_requests r
      left join voxsol.contacts c on c.id = r.contact_id and c.user_id = r.user_id
      left join voxsol.proposals p on p.id = r.proposal_id and p.user_id = r.user_id
      where r.user_id = ${id} and r.grant_id = ${grant}
      order by r.created_at desc, r.id desc
      limit 10
    `;
    return rows.map((row) => parseRow(GrantRequestRow, row));
  });
}

/** True when this user has a live connected grant whose scopes include propose. */
export async function userCanPropose(db: Queryable, userId: string): Promise<boolean> {
  const id = parseInput(UserId, userId);
  return guard(async () => {
    const rows = await db`
      select 1 as one from voxsol.oauth_grants
      where user_id = ${id} and connected and revoked_by is null
        and expires_at > voxsol.clock() and 'propose' = any (scopes)
      limit 1
    `;
    return rows.length > 0;
  });
}

export interface AgentInbox {
  /** Who paused this user's requests, if anyone did. */
  readonly pausedBy: 'user' | 'client' | null;
  readonly canPropose: boolean;
  readonly requests: readonly InboxRequest[];
}

/** What the app's inbox shows, on one connection: the app polls this, and an instance has three. */
export async function readAgentInbox(db: Queryable, userId: string): Promise<AgentInbox> {
  return guard(() =>
    inTransaction(db, async (tx) => ({
      pausedBy: await readAgentPause(tx, userId),
      canPropose: await userCanPropose(tx, userId),
      requests: await listInboxRequests(tx, userId),
    })),
  );
}
