import * as z from 'zod';
import type { Queryable, Tx } from '../client.ts';
import { appendAudit } from '../audit/audit-log.ts';
import { DbError, guard } from '../errors.ts';
import {
  Base58Signature,
  parseInput,
  parseRow,
  PositiveBaseUnits,
  RowId,
  UserId,
} from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import { AGENT_KINDS } from './input.ts';

const HeldSignature = z.object({ signature: Base58Signature.nullable() });
const MarkedRow = z.object({ id: RowId, kind: z.enum(AGENT_KINDS) });
const PaidRow = z.object({ paid: z.boolean() });
const YoungRow = z.object({ young: z.boolean() });
const ReleaseReasonSchema = z.enum(['failed', 'absent']);
const UnpaidRow = z
  .object({ user_id: UserId, signature: Base58Signature })
  .transform((row) => ({ userId: row.user_id, signature: row.signature }));

/** `claimed` stored it. `already` is this signature on this ask. Anything else is `gone`. */
export type AllowanceClaim = 'claimed' | 'already' | 'gone';

/** `marked` wrote the clock and the audit entry. `already` was marked. Anything else is `gone`. */
export type AllowancePaid = 'marked' | 'already' | 'gone';

/** `released` cleared the claim. `waiting` is too young to call absent. Anything else is `gone`. */
export type AllowanceRelease = 'released' | 'waiting' | 'gone';

/** Why a claim is cleared. `absent` waits ten minutes. `failed` does not. */
export type ReleaseReason = z.infer<typeof ReleaseReasonSchema>;

/** One unpaid claim: the user it belongs to and the signature stored on it. */
export interface UnpaidClaim {
  readonly userId: string;
  readonly signature: string;
}

async function writeClaim(
  tx: Tx,
  userId: string,
  requestId: string,
  sig: string,
  units: string,
): Promise<AllowanceClaim> {
  const wrote = await tx`
    update voxsol.agent_requests
    set allowance_signature = ${sig}, allowance_base_units = ${units}
    where id = ${requestId} and user_id = ${userId}
      and status = 'pending' and proposal_id is null
      and allowance_signature is null and allowance_claimed_at is null
      and allowance_base_units is null and allowance_paid_at is null
      and expires_at > voxsol.clock()
    returning id
  `;
  if (wrote.length > 0) return 'claimed';
  const held = await tx`
    select allowance_signature as signature
    from voxsol.agent_requests
    where id = ${requestId} and user_id = ${userId}
  `;
  if (held[0] === undefined) return 'gone';
  return parseRow(HeldSignature, held[0]).signature === sig ? 'already' : 'gone';
}

/**
 * Stores this signature and these base units on the ask once. The claim
 * time is the database clock. Only a pending, unlinked, unclaimed,
 * unexpired ask of this user takes it. The same signature again is
 * `already` and writes nothing. A different signature, another ask, or one
 * that is no longer waiting is `gone`. A signature already stored on a
 * different ask is `gone` too: the unique index aborts that write.
 */
export async function claimAllowanceSignature(
  db: Queryable,
  userId: string,
  requestId: string,
  signature: string,
  baseUnits: string,
): Promise<AllowanceClaim> {
  const id = parseInput(UserId, userId);
  const request = parseInput(RowId, requestId);
  const sig = parseInput(Base58Signature, signature);
  const units = parseInput(PositiveBaseUnits, baseUnits);
  try {
    return await guard(() => inTransaction(db, (tx) => writeClaim(tx, id, request, sig, units)));
  } catch (error) {
    if (error instanceof DbError && error.code === 'conflict') return 'gone';
    throw error;
  }
}

async function claimIsYoung(tx: Tx, userId: string, sig: string): Promise<boolean> {
  const held = await tx`
    select allowance_claimed_at > voxsol.clock() - interval '10 minutes' as young
    from voxsol.agent_requests
    where user_id = ${userId} and allowance_signature = ${sig}
      and allowance_paid_at is null and status = 'pending' and proposal_id is null
  `;
  if (held[0] === undefined) return false;
  return parseRow(YoungRow, held[0]).young;
}

async function clearClaim(
  tx: Tx,
  userId: string,
  sig: string,
  reason: ReleaseReason,
): Promise<AllowanceRelease> {
  const rows = await tx`
    update voxsol.agent_requests
    set allowance_signature = null,
        allowance_claimed_at = null,
        allowance_base_units = null,
        status = case
          when expires_at <= voxsol.clock() then 'expired'
          else status
        end
    where user_id = ${userId} and allowance_signature = ${sig}
      and allowance_paid_at is null and status = 'pending' and proposal_id is null
      and (
        ${reason}::text <> 'absent'
        or allowance_claimed_at <= voxsol.clock() - interval '10 minutes'
      )
    returning id, kind
  `;
  const row = rows[0];
  if (row === undefined) {
    return reason === 'absent' && (await claimIsYoung(tx, userId, sig)) ? 'waiting' : 'gone';
  }
  const marked = parseRow(MarkedRow, row);
  await appendAudit(tx, userId, {
    kind: 'allowance_released',
    proposalId: null,
    data: { requestId: marked.id, requestKind: marked.kind, signature: sig },
  });
  return 'released';
}

/**
 * Clears a claim whose signature failed, or never landed. `absent` waits
 * until the claim is ten minutes old, by the database clock, because a
 * blockhash is long dead by then. The ask is waiting again, or expired
 * when its time has passed. Each release writes an audit entry.
 */
export async function releaseAllowanceClaim(
  db: Queryable,
  userId: string,
  signature: string,
  reason: ReleaseReason,
): Promise<AllowanceRelease> {
  const id = parseInput(UserId, userId);
  const sig = parseInput(Base58Signature, signature);
  const why = parseInput(ReleaseReasonSchema, reason);
  return guard(() => inTransaction(db, (tx) => clearClaim(tx, id, sig, why)));
}

/** An inbox read proves at most this many of the user's claims from the last hour. */
const READ_CAP = 3;
/** The daily job proves at most this many unpaid claims, oldest first, including older ones. */
const JOB_CAP = 50;
/** At most this many unpaid claims from one user in a daily run, so one user cannot fill it. */
const PER_USER = 3;

async function recentUnpaid(db: Queryable, userId: string): Promise<UnpaidClaim[]> {
  const rows = await db`
    select user_id, allowance_signature as signature
    from voxsol.agent_requests
    where allowance_signature is not null and allowance_paid_at is null
      and status = 'pending' and proposal_id is null
      and user_id = ${userId}::uuid
      and allowance_claimed_at > voxsol.clock() - interval '1 hour'
    order by allowance_claimed_at, id
    limit ${READ_CAP}
  `;
  return rows.map((row) => parseRow(UnpaidRow, row));
}

async function oldestUnpaid(db: Queryable): Promise<UnpaidClaim[]> {
  const rows = await db`
    select user_id, signature
    from (
      select user_id, allowance_signature as signature, allowance_claimed_at, id,
        row_number() over (partition by user_id order by allowance_claimed_at, id) as n
      from voxsol.agent_requests
      where allowance_signature is not null and allowance_paid_at is null
        and status = 'pending' and proposal_id is null
    ) ranked
    where n <= ${PER_USER}
    order by allowance_claimed_at, id
    limit ${JOB_CAP}
  `;
  return rows.map((row) => parseRow(UnpaidRow, row));
}

/** This user's claims from the last hour, oldest first, at most three. Older claims wait for the daily job. */
export async function listUnpaidAllowanceClaims(
  db: Queryable,
  userId: string,
): Promise<UnpaidClaim[]> {
  const id = parseInput(UserId, userId);
  return guard(() => recentUnpaid(db, id));
}

/** The oldest unpaid claims for the daily job, at most three per user and fifty in all. */
export async function listEveryUnpaidAllowanceClaim(db: Queryable): Promise<UnpaidClaim[]> {
  return guard(() => oldestUnpaid(db));
}

async function markClaimed(tx: Tx, userId: string, sig: string): Promise<AllowancePaid> {
  const rows = await tx`
    update voxsol.agent_requests
    set allowance_paid_at = voxsol.clock()
    where user_id = ${userId} and allowance_signature = ${sig}
      and status = 'pending' and proposal_id is null
      and allowance_paid_at is null
    returning id, kind
  `;
  const row = rows[0];
  if (row !== undefined) {
    const marked = parseRow(MarkedRow, row);
    await appendAudit(tx, userId, {
      kind: 'allowance_paid',
      proposalId: null,
      data: { requestId: marked.id, requestKind: marked.kind, signature: sig },
    });
    return 'marked';
  }
  const held = await tx`
    select allowance_paid_at is not null as paid
    from voxsol.agent_requests
    where user_id = ${userId} and allowance_signature = ${sig}
  `;
  if (held[0] === undefined) return 'gone';
  return parseRow(PaidRow, held[0]).paid ? 'already' : 'gone';
}

/**
 * Marks the ask that holds this signature, once the chain has called that
 * signature final. The clock is the database's. A second call is `already`
 * and writes nothing. No signature on this user's asks is `gone`.
 */
export async function markAllowancePaid(
  db: Queryable,
  userId: string,
  signature: string,
): Promise<AllowancePaid> {
  const id = parseInput(UserId, userId);
  const sig = parseInput(Base58Signature, signature);
  return guard(() => inTransaction(db, (tx) => markClaimed(tx, id, sig)));
}
