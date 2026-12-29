import * as z from 'zod';
import type { Queryable, Tx } from '../client.ts';
import { DbError, guard } from '../errors.ts';
import { BaseUnits, parseInput, parseRow, RowId, UserId } from '../schemas.ts';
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
 * every new proposal of the user's. Every path that takes it takes it
 * before the user's audit chain lock (createProposal, claimProposal), so
 * two of them never wait on each other in opposite orders.
 */
export async function lockUsersProposals(tx: Tx, userId: string): Promise<void> {
  await tx`select pg_advisory_xact_lock(hashtextextended(${`voxsol.proposals:${userId}`}, 0))`;
}

/** The finalized block height, as the caller's own RPC read it: a u64, or null when it couldn't. */
const Height = BaseUnits.nullable();

/**
 * How old a claim must be by the database's clock before a finalized height
 * can stop it counting: a transaction's blockhash lives about 150 blocks
 * (a minute or so), so an RPC reporting too high a height can't free an
 * action claimed moments ago.
 */
export const MIN_LAPSED_CLAIM_AGE_S = 120;

/**
 * Whether another of the user's proposals than `except` is submitted and
 * can still land; the caller holds the lock. One whose claimed transaction's
 * last valid height is below `finalizedHeight` (the finalized chain is past
 * it) can never land, so it no longer counts, even while its outcome is
 * still being looked up, once its claim is MIN_LAPSED_CLAIM_AGE_S old.
 * Without a height, or without a claimed height on record, every submitted
 * proposal counts.
 */
async function submittedOtherThan(
  tx: Tx,
  userId: string,
  except: string | null,
  finalizedHeight: string | null,
): Promise<boolean> {
  const rows = await tx`
    select exists (
      select 1 from voxsol.proposals
      where user_id = ${userId} and status = 'submitted'
        and (${except}::uuid is null or id <> ${except}::uuid)
        and (${finalizedHeight}::numeric is null
          or claimed_last_valid_block_height is null
          or claimed_last_valid_block_height >= ${finalizedHeight}::numeric
          or status_changed_at > voxsol.clock() - make_interval(secs => ${MIN_LAPSED_CLAIM_AGE_S}))
    ) as in_flight
  `;
  return parseRow(z.object({ in_flight: z.boolean() }), rows[0]).in_flight;
}

/**
 * Whether one of the user's actions, a send or a swap, is submitted and not
 * yet final or failed, read under the user's proposals lock, which a claim
 * takes too: a plan that checks this and then stores its proposal in the
 * same transaction does both as one step, and a claim at the same moment
 * comes wholly before it or wholly after. One action in flight per user,
 * across sends and swaps. `finalizedHeight` is the finalized block height
 * the caller's RPC reads now (a decimal string): an action whose claimed
 * transaction can no longer land doesn't count (submittedOtherThan).
 */
export async function actionInFlight(
  tx: Tx,
  userId: string,
  finalizedHeight: string | null = null,
): Promise<boolean> {
  const id = parseInput(UserId, userId);
  const height = parseInput(Height, finalizedHeight);
  return guard(async () => {
    await lockUsersProposals(tx, id);
    return submittedOtherThan(tx, id, null, height);
  });
}

/**
 * A send's or swap's submit claim, under the user's proposals lock
 * (actionInFlight) and then the proposal's row lock. While another of the
 * user's proposals is submitted and can still land (by `finalizedHeight`,
 * as actionInFlight) it refuses (action_in_flight): one action in flight
 * per user. Otherwise it approves
 * the proposal while it is still pending (proposal_expired once its 10
 * minutes are up by the database's clock), then markProposalSubmitted with
 * the issued transaction it sends. Two claims at once take turns on the
 * lock, so the second finds the proposal submitted and gets
 * `already_claimed`, never invalid_transition from approving a proposal the
 * first already moved. Exactly one caller ever gets `claimed`. Run it
 * inside a transaction with whatever the claim records (the approval, the
 * signature, the ledger).
 */
export async function claimProposal(
  tx: Tx,
  userId: string,
  proposalId: string,
  transactionSignature: string,
  claimedTransaction: ClaimedInput,
  finalizedHeight: string | null = null,
): Promise<SubmitClaim> {
  const id = parseInput(UserId, userId);
  const proposal = parseInput(RowId, proposalId);
  const height = parseInput(Height, finalizedHeight);
  await guard(async () => {
    await lockUsersProposals(tx, id);
    if (await submittedOtherThan(tx, id, proposal, height)) throw new DbError('action_in_flight');
  });
  const locked = await lockProposal(tx, userId, proposalId);
  if (locked === null) throw new DbError('proposal_not_found');
  if (locked.status === 'pending') await approveProposal(tx, userId, proposalId);
  return markProposalSubmitted(tx, userId, proposalId, transactionSignature, claimedTransaction);
}

/** A submitted proposal and whose it is, for a job that settles what nobody is following. */
export interface SubmittedProposal {
  readonly userId: string;
  readonly proposal: Proposal;
}

/** A submitted send and whose it is. */
export type SubmittedSend = SubmittedProposal;

const OwnerRow = z.object({ user_id: UserId });

/**
 * Every user's sends that are submitted and not yet final or failed, the
 * longest waiting first, at most `limit`: what the daily housekeeping job
 * settles for users who closed the app right after approving.
 */
export async function listSubmittedSends(db: Queryable, limit: number): Promise<SubmittedSend[]> {
  return listSubmittedProposals(db, 'send', limit);
}

/** The same for one kind of proposal: sends, or swaps. */
export async function listSubmittedProposals(
  db: Queryable,
  kind: 'send' | 'swap',
  limit: number,
): Promise<SubmittedProposal[]> {
  const count = parseInput(z.int().min(1).max(100), limit);
  const which = parseInput(z.enum(['send', 'swap']), kind);
  return guard(async () => {
    const rows = await db`
      select * from voxsol.proposals
      where kind = ${which} and status = 'submitted'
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
