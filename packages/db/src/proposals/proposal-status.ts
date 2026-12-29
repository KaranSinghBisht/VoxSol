import type { Queryable } from '../client.ts';
import { DbError, guard } from '../errors.ts';
import * as z from 'zod';
import {
  Base58Signature,
  BaseUnits,
  FixedCode,
  parseInput,
  parseRow,
  RowId,
  UserId,
} from '../schemas.ts';
import type { ProposalStatus } from './proposal-input.ts';
import { ProposalRow, type Proposal } from './proposal-row.ts';

interface Move {
  readonly status: ProposalStatus;
  readonly failureCode: string | null;
}

/**
 * Moves one of the user's proposals to a new status. Whether the move is
 * allowed, and when it happened, is the database's decision
 * (migrations/0004_proposals.sql): invalid_transition, or proposal_expired
 * for an approval after the 10 minutes by its clock. proposal_not_found if
 * the user has no proposal with this ID.
 */
async function move(
  db: Queryable,
  userId: string,
  proposalId: string,
  change: Move,
): Promise<Proposal> {
  const id = parseInput(UserId, userId);
  const proposal = parseInput(RowId, proposalId);
  return guard(async () => {
    const rows = await db`
      update voxsol.proposals
      set status = ${change.status}, failure_code = ${change.failureCode}
      where id = ${proposal} and user_id = ${id}
      returning *
    `;
    if (rows[0] === undefined) throw new DbError('proposal_not_found');
    return parseRow(ProposalRow, rows[0]);
  });
}

/** pending to approved: the user tapped or used their passkey, before the proposal expired. */
export async function approveProposal(
  db: Queryable,
  userId: string,
  proposalId: string,
): Promise<Proposal> {
  return move(db, userId, proposalId, { status: 'approved', failureCode: null });
}

/** pending to cancelled: the user, or Claude through cancel_proposal, called it off. */
export async function cancelProposal(
  db: Queryable,
  userId: string,
  proposalId: string,
): Promise<Proposal> {
  return move(db, userId, proposalId, { status: 'cancelled', failureCode: null });
}

/** submitted to finalized: the transaction is finalized on chain. */
export async function markProposalFinalized(
  db: Queryable,
  userId: string,
  proposalId: string,
): Promise<Proposal> {
  return move(db, userId, proposalId, { status: 'finalized', failureCode: null });
}

/**
 * approved or submitted to failed, with a fixed reason such as
 * "browser_check_refused" or "transaction_failed": never an error message.
 */
export async function markProposalFailed(
  db: Queryable,
  userId: string,
  proposalId: string,
  failureCode: string,
): Promise<Proposal> {
  const code = parseInput(FixedCode, failureCode);
  return move(db, userId, proposalId, { status: 'failed', failureCode: code });
}

/** The outcome of claiming the right to send a proposal's signed transaction. */
export type SubmitClaim =
  | { readonly outcome: 'claimed'; readonly proposal: Proposal }
  | { readonly outcome: 'already_claimed'; readonly proposal: Proposal };

/** Statuses a proposal can only reach after someone claimed it. */
const CLAIMED: ReadonlySet<ProposalStatus> = new Set(['submitted', 'finalized']);

/** Which issued transaction a send's claim takes (migration 0011). */
const ClaimedInput = z.strictObject({
  messageHash: z.string().regex(/^[0-9a-f]{64}$/),
  lastValidBlockHeight: BaseUnits,
});

export type ClaimedInput = z.input<typeof ClaimedInput>;

/**
 * approved to submitted, recording the transaction's signature: the claim
 * that stops one signed transaction from being sent twice. Exactly one
 * caller gets `claimed` and may send; every other caller, now or later,
 * gets `already_claimed` with the proposal as it stands (and its recorded
 * signature) and must not send. Two callers at the same moment are settled
 * by the row lock: the second waits, then finds the status changed. A
 * proposal that was never approved, or was cancelled, expired or failed
 * before a claim, still throws (invalid_transition, proposal_not_found).
 *
 * A send passes `claimed`, the issued transaction it is sending (its message
 * hash and last valid block height), which is recorded with the claim. The
 * database refuses one that wasn't issued for this proposal, and a send with
 * issued transactions claimed without one (invalid_input).
 */
export async function markProposalSubmitted(
  db: Queryable,
  userId: string,
  proposalId: string,
  transactionSignature: string,
  claimedTransaction?: ClaimedInput,
): Promise<SubmitClaim> {
  const id = parseInput(UserId, userId);
  const proposal = parseInput(RowId, proposalId);
  const signature = parseInput(Base58Signature, transactionSignature);
  const claim =
    claimedTransaction === undefined ? null : parseInput(ClaimedInput, claimedTransaction);
  return guard(async () => {
    const claimed = await db`
      update voxsol.proposals set status = 'submitted', transaction_signature = ${signature},
        claimed_message_hash = ${claim?.messageHash ?? null},
        claimed_last_valid_block_height = ${claim?.lastValidBlockHeight ?? null}
      where id = ${proposal} and user_id = ${id} and status = 'approved'
      returning *
    `;
    if (claimed[0] !== undefined) {
      return { outcome: 'claimed', proposal: parseRow(ProposalRow, claimed[0]) } as const;
    }
    const rows =
      await db`select * from voxsol.proposals where id = ${proposal} and user_id = ${id}`;
    if (rows[0] === undefined) throw new DbError('proposal_not_found');
    const current = parseRow(ProposalRow, rows[0]);
    const wasClaimed =
      CLAIMED.has(current.status) ||
      (current.status === 'failed' && current.transactionSignature !== null);
    if (!wasClaimed) throw new DbError('invalid_transition');
    return { outcome: 'already_claimed', proposal: current } as const;
  });
}
