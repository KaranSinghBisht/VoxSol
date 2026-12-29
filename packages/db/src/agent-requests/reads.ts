import { AMOUNT_UNITS, TOKEN_SYMBOLS, type TokenSymbol } from '@voxsol/intents';
import * as z from 'zod';
import type { Queryable } from '../client.ts';
import { guard } from '../errors.ts';
import {
  Base58Signature,
  parseInput,
  parseRow,
  PositiveBaseUnits,
  RowId,
  SolanaAddress,
  UserId,
} from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import { AGENT_KINDS } from './input.ts';
import { readAgentPause } from './pause.ts';
import { GrantRequestRow, InboxRow, type GrantRequest, type InboxRequest } from './rows.ts';

const ClaimedAskRow = z
  .object({
    id: RowId,
    kind: z.enum(AGENT_KINDS),
    from_symbol: z.enum(TOKEN_SYMBOLS).nullable(),
    to_symbol: z.enum(TOKEN_SYMBOLS).nullable(),
    token_symbol: z.enum(TOKEN_SYMBOLS).nullable(),
    amount: z.string(),
    unit: z.enum(AMOUNT_UNITS),
    contact_address: SolanaAddress.nullable(),
    paid: z.boolean(),
    wallet_address: z.string().nullable(),
    allowance_base_units: PositiveBaseUnits,
    allowance_claimed_at: z.date(),
  })
  .transform((row) => ({
    id: row.id,
    kind: row.kind,
    from: row.from_symbol,
    to: row.to_symbol,
    token: row.token_symbol,
    amount: row.amount,
    unit: row.unit,
    contact: row.contact_address,
    paid: row.paid,
    wallet: row.wallet_address,
    baseUnits: BigInt(row.allowance_base_units),
    claimedAt: row.allowance_claimed_at,
  }));

/** The ask that holds this signature, for the chain check. Null when this user has none. */
export type ClaimedAsk = {
  readonly id: string;
  readonly kind: 'send' | 'swap';
  readonly from: TokenSymbol | null;
  readonly to: TokenSymbol | null;
  readonly token: TokenSymbol | null;
  readonly amount: string;
  readonly unit: 'token' | 'inr' | 'usd';
  readonly contact: string | null;
  readonly paid: boolean;
  readonly wallet: string | null;
  /** Exact base units stored with the claim. The chain check matches these. */
  readonly baseUnits: bigint;
  /** When the signature was stored. The chain block must be no earlier, within two minutes. */
  readonly claimedAt: Date;
};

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
        and r.allowance_signature is null and r.allowance_paid_at is null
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
            and r.allowance_signature is null and r.allowance_paid_at is null
            then 'expired'
          else r.status
        end as status,
        case
          when r.status = 'pending' and r.proposal_id is null and r.expires_at > voxsol.clock()
            and r.allowance_signature is null and r.allowance_paid_at is null
            then floor(extract(epoch from (r.expires_at - voxsol.clock())))::int
          else null
        end as seconds_left,
        (r.allowance_paid_at is not null) as allowance_paid,
        (r.allowance_signature is not null) as allowance_claimed,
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

/**
 * The ask this user claimed with this signature. Paid or not, it is the row
 * the chain check marks. Another user's signature is null.
 */
export async function readClaimedAsk(
  db: Queryable,
  userId: string,
  signature: string,
): Promise<ClaimedAsk | null> {
  const id = parseInput(UserId, userId);
  const sig = parseInput(Base58Signature, signature);
  return guard(async () => {
    const rows = await db`
      select r.id, r.kind, r.from_symbol, r.to_symbol, r.token_symbol, r.amount, r.unit,
        c.address as contact_address,
        (r.allowance_paid_at is not null) as paid,
        u.wallet_address,
        r.allowance_base_units,
        r.allowance_claimed_at
      from voxsol.agent_requests r
      join voxsol.users u on u.id = r.user_id
      left join voxsol.contacts c on c.id = r.contact_id and c.user_id = r.user_id
      where r.user_id = ${id} and r.allowance_signature = ${sig}
    `;
    const row = rows[0];
    return row === undefined ? null : parseRow(ClaimedAskRow, row);
  });
}

const WaitingRow = z
  .object({
    kind: z.enum(AGENT_KINDS),
    from_symbol: z.enum(TOKEN_SYMBOLS).nullable(),
    token_symbol: z.enum(TOKEN_SYMBOLS).nullable(),
    amount: z.string(),
    unit: z.enum(AMOUNT_UNITS),
  })
  .transform((row) => ({
    kind: row.kind,
    from: row.from_symbol,
    token: row.token_symbol,
    amount: row.amount,
    unit: row.unit,
  }));

/** A pending ask this user can still claim: unlinked, unclaimed, and in time. */
export type WaitingAsk = {
  readonly kind: 'send' | 'swap';
  readonly from: TokenSymbol | null;
  readonly token: TokenSymbol | null;
  readonly amount: string;
  readonly unit: 'token' | 'inr' | 'usd';
};

/**
 * The ask as it waits, for the claim's amount check. Null when it is not
 * this user's, or it is linked, claimed, paid, or past its time.
 */
export async function readWaitingAsk(
  db: Queryable,
  userId: string,
  requestId: string,
): Promise<WaitingAsk | null> {
  const id = parseInput(UserId, userId);
  const request = parseInput(RowId, requestId);
  return guard(async () => {
    const rows = await db`
      select r.kind, r.from_symbol, r.token_symbol, r.amount, r.unit
      from voxsol.agent_requests r
      where r.id = ${request} and r.user_id = ${id}
        and r.status = 'pending' and r.proposal_id is null
        and r.allowance_signature is null and r.allowance_paid_at is null
        and r.expires_at > voxsol.clock()
    `;
    const row = rows[0];
    return row === undefined ? null : parseRow(WaitingRow, row);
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
