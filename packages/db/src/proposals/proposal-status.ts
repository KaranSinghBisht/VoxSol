import type { Queryable } from '../client.ts';
import { DbError, guard } from '../errors.ts';
import {
  Base58Signature,
  FixedCode,
  Moment,
  parseInput,
  parseRow,
  RowId,
  UserId,
} from '../schemas.ts';
import type { ProposalStatus } from './proposal-input.ts';
import { ProposalRow, type Proposal } from './proposal-row.ts';

interface Move {
  readonly status: ProposalStatus;
  readonly signature: string | null;
  readonly failureCode: string | null;
}

/**
 * Moves one of the user's proposals to a new status. Whether the move is
 * allowed is the database's decision (migrations/0004_proposals.sql), so
 * it is decided once: invalid_transition, or proposal_expired for an
 * approval after the 10 minutes. proposal_not_found if the user has no
 * proposal with this ID.
 */
async function move(
  db: Queryable,
  userId: string,
  proposalId: string,
  change: Move,
  now: Date,
): Promise<Proposal> {
  const id = parseInput(UserId, userId);
  const proposal = parseInput(RowId, proposalId);
  const at = parseInput(Moment, now);
  return guard(async () => {
    const rows = await db`
      update voxsol.proposals
      set status = ${change.status},
          status_changed_at = ${at},
          transaction_signature = coalesce(${change.signature}, transaction_signature),
          failure_code = ${change.failureCode}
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
  now: Date,
): Promise<Proposal> {
  return move(
    db,
    userId,
    proposalId,
    { status: 'approved', signature: null, failureCode: null },
    now,
  );
}

/** pending to cancelled: the user, or Claude through cancel_proposal, called it off. */
export async function cancelProposal(
  db: Queryable,
  userId: string,
  proposalId: string,
  now: Date,
): Promise<Proposal> {
  return move(
    db,
    userId,
    proposalId,
    { status: 'cancelled', signature: null, failureCode: null },
    now,
  );
}

/** approved to submitted: the signed transaction was sent, with this signature. */
export async function markProposalSubmitted(
  db: Queryable,
  userId: string,
  proposalId: string,
  transactionSignature: string,
  now: Date,
): Promise<Proposal> {
  const signature = parseInput(Base58Signature, transactionSignature);
  return move(db, userId, proposalId, { status: 'submitted', signature, failureCode: null }, now);
}

/** submitted to finalized: the transaction is finalized on chain. */
export async function markProposalFinalized(
  db: Queryable,
  userId: string,
  proposalId: string,
  now: Date,
): Promise<Proposal> {
  return move(
    db,
    userId,
    proposalId,
    { status: 'finalized', signature: null, failureCode: null },
    now,
  );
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
  now: Date,
): Promise<Proposal> {
  const code = parseInput(FixedCode, failureCode);
  return move(
    db,
    userId,
    proposalId,
    { status: 'failed', signature: null, failureCode: code },
    now,
  );
}
