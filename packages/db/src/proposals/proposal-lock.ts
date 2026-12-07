import { z } from 'zod';
import type { Queryable, Tx } from '../client.ts';
import { DbError, guard } from '../errors.ts';
import { parseInput, parseRow, RowId, UserId } from '../schemas.ts';
import {
  approveProposal,
  markProposalSubmitted,
  type ClaimedInput,
  type SubmitClaim,
} from './proposal-status.ts';
import { ProposalRow, type Proposal } from './proposal-row.ts';

/**
 * The user's proposal with this ID, its row locked until `tx` ends
 * (`select ... for update`), or null when the user has none such. Whoever
 * moves a proposal reads it this way first, so two requests that would
 * move the same one take turns, and the second decides on what the first
 * left: a claim, a cancel, a finalize or a fail never races another.
 */
export async function lockProposal(
  tx: Tx,
  userId: string,
  proposalId: string,
): Promise<Proposal | null> {
  const id = parseInput(UserId, userId);
  const proposal = parseInput(RowId, proposalId);
  return guard(async () => {
    const rows = await tx`
      select * from voxsol.proposals where id = ${proposal} and user_id = ${id} for update
    `;
    return rows[0] === undefined ? null : parseRow(ProposalRow, rows[0]);
  });
}

/**
 * Takes the user's proposals lock for the rest of `tx`: the one a new
 * proposal's insert takes for the 3-pending and 10-an-hour limits
 * (migrations/0004_proposals.sql), so whatever holds it takes turns with
 * every new proposal of the user's.
 */
async function lockUsersProposals(tx: Tx, userId: string): Promise<void> {
  await tx`select pg_advisory_xact_lock(hashtextextended(${`voxsol.proposals:${userId}`}, 0))`;
}

/**
 * Whether a send of the user's is submitted and not yet final or failed,
 * read under the user's proposals lock, which a claim takes too: a plan
 * that checks this and then stores its proposal in the same transaction
 * does both as one step, and a claim at the same moment comes wholly
 * before it or wholly after.
 */
export async function sendInFlight(tx: Tx, userId: string): Promise<boolean> {
  const id = parseInput(UserId, userId);
  return guard(async () => {
    await lockUsersProposals(tx, id);
    const rows = await tx`
      select exists (
        select 1 from voxsol.proposals
        where user_id = ${id} and kind = 'send' and status = 'submitted'
      ) as in_flight
    `;
    return parseRow(z.object({ in_flight: z.boolean() }), rows[0]).in_flight;
  });
}

/**
 * A send's submit claim, under the user's proposals lock (sendInFlight)
 * and then the proposal's row lock: approves it first
 * while it is still pending (proposal_expired once its 10 minutes are up by
 * the database's clock), then markProposalSubmitted with the issued
 * transaction it sends. Two claims at once take turns on the lock, so the
 * second finds the proposal submitted and gets `already_claimed`, never
 * invalid_transition from approving a proposal the first already moved.
 * Exactly one caller ever gets `claimed`. Run it inside a transaction with
 * whatever the claim records (the approval, the signature, the ledger).
 */
export async function claimProposal(
  tx: Tx,
  userId: string,
  proposalId: string,
  transactionSignature: string,
  claimedTransaction: ClaimedInput,
): Promise<SubmitClaim> {
  await guard(() => lockUsersProposals(tx, parseInput(UserId, userId)));
  const locked = await lockProposal(tx, userId, proposalId);
  if (locked === null) throw new DbError('proposal_not_found');
  if (locked.status === 'pending') await approveProposal(tx, userId, proposalId);
  return markProposalSubmitted(tx, userId, proposalId, transactionSignature, claimedTransaction);
}

/** A submitted send and whose it is, for a job that settles sends nobody is following. */
export interface SubmittedSend {
  readonly userId: string;
  readonly proposal: Proposal;
}

const OwnerRow = z.object({ user_id: UserId });

/**
 * Every user's sends that are submitted and not yet final or failed, the
 * longest waiting first, at most `limit`: what the daily housekeeping job
 * settles for users who closed the app right after approving.
 */
export async function listSubmittedSends(db: Queryable, limit: number): Promise<SubmittedSend[]> {
  const count = parseInput(z.int().min(1).max(100), limit);
  return guard(async () => {
    const rows = await db`
      select * from voxsol.proposals
      where kind = 'send' and status = 'submitted'
      order by status_changed_at, id
      limit ${count}
    `;
    return rows.map((row) => ({
      userId: parseRow(OwnerRow, row).user_id,
      proposal: parseRow(ProposalRow, row),
    }));
  });
}

const ClockRow = z.object({ now: z.date() });

/** The database's clock now: voxsol.clock(), which every stored time comes from. */
export async function databaseClock(db: Queryable): Promise<Date> {
  return guard(async () => {
    const rows = await db`select voxsol.clock() as now`;
    return parseRow(ClockRow, rows[0]).now;
  });
}
