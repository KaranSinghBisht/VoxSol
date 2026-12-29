import * as z from 'zod';
import type { Queryable, Tx } from '../client.ts';
import { DbError, guard } from '../errors.ts';
import { parseInput, parseRow, RowId, UserId } from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import { EXPIRED_PER_RUN, EXPIRED_PER_USER, expireOverdueIn } from './expiry.ts';
import { NewProposal } from './proposal-input.ts';
import { lockUsersProposals } from './proposal-lock.ts';
import { ProposalRow, type Proposal } from './proposal-row.ts';

type ProposalInput = z.output<typeof NewProposal>;

/**
 * The address of one of this user's own live contacts, under the address
 * book's lock, so no change can remove it before the proposal lands.
 */
async function contactAddress(tx: Tx, userId: string, contactId: string): Promise<string> {
  await tx`select voxsol.lock_address_book(${userId})`;
  const rows = await tx`
    select address from voxsol.contacts
    where id = ${contactId} and user_id = ${userId} and removed_by is null
  `;
  if (rows[0] === undefined) throw new DbError('contact_not_found');
  return parseRow(z.object({ address: z.string() }), rows[0]).address;
}

/** Inserts the proposal. Its status (pending) and every time are the database's to set. */
async function insertProposal(tx: Tx, userId: string, input: ProposalInput): Promise<Proposal> {
  const { bounds } = input;
  const swap = bounds.kind === 'swap' ? bounds : null;
  const send = bounds.kind === 'send' ? bounds : null;
  const recipient = send === null ? null : await contactAddress(tx, userId, send.contactId);
  // json() sends a value as jsonb, serialized once by the driver.
  const rebuild = input.rebuild === null ? null : tx.json(input.rebuild);
  const rows = await tx`
    insert into voxsol.proposals (
      user_id, source, kind, intent, language, preview_text, preview_speech,
      input_mint, input_amount, output_mint, min_output_amount, contact_id, recipient_address,
      max_fee_lamports, unsigned_transaction, rebuild
    ) values (
      ${userId}, ${input.source}, ${bounds.kind}, ${tx.json(input.intent)},
      ${input.language}, ${input.previewText}, ${input.previewSpeech},
      ${bounds.inputMint}, ${bounds.inputAmount}, ${swap?.outputMint ?? null},
      ${swap?.minOutputAmount ?? null}, ${send?.contactId ?? null}, ${recipient},
      ${bounds.maxFeeLamports}, ${input.unsignedTransaction}, ${rebuild}
    )
    returning *
  `;
  return parseRow(ProposalRow, rows[0]);
}

/**
 * Puts a proposal in the user's approvals inbox, pending for 10 minutes by
 * the database's clock. It takes the user's proposals lock first, before
 * expiring overdue proposals writes their audit entries under the audit
 * chain's lock, in the order a claim takes them, so a plan and a claim
 * never wait on each other. Overdue pending proposals are expired first. The
 * database refuses a 4th pending proposal (proposal_limit_pending) and an
 * 11th in an hour (proposal_limit_hourly). A send must name one of the
 * user's own contacts that is not removed (contact_not_found); its address
 * is copied from there, and a foreign key holds it to that contact.
 */
export async function createProposal(
  db: Queryable,
  userId: string,
  proposal: NewProposal,
): Promise<Proposal> {
  const id = parseInput(UserId, userId);
  const input = parseInput(NewProposal, proposal);
  return guard(() =>
    inTransaction(db, async (tx) => {
      await lockUsersProposals(tx, id);
      await expireOverdueIn(tx, id, EXPIRED_PER_USER);
      return insertProposal(tx, id, input);
    }),
  );
}

/**
 * Marks the user's pending proposals whose 10 minutes are up as expired,
 * each with its `outcome` audit entry in the same transaction (expiry.ts).
 * Returns how many.
 */
export async function expireOverdueProposals(db: Queryable, userId: string): Promise<number> {
  const id = parseInput(UserId, userId);
  return guard(() => inTransaction(db, (tx) => expireOverdueIn(tx, id, EXPIRED_PER_USER)));
}

/**
 * The same for every user, for the daily housekeeping job: at most
 * EXPIRED_PER_RUN a run, each with its `outcome` audit entry, in one
 * transaction. Returns how many; a later run takes any left.
 */
export async function expireAllOverdueProposals(db: Queryable): Promise<number> {
  return guard(() => inTransaction(db, (tx) => expireOverdueIn(tx, null, EXPIRED_PER_RUN)));
}

/** The user's proposal with this ID, in any status, or null. */
export async function getProposal(
  db: Queryable,
  userId: string,
  proposalId: string,
): Promise<Proposal | null> {
  const id = parseInput(UserId, userId);
  const proposal = parseInput(RowId, proposalId);
  return guard(async () => {
    const rows = await db`
      select * from voxsol.proposals where id = ${proposal} and user_id = ${id}
    `;
    return rows[0] === undefined ? null : parseRow(ProposalRow, rows[0]);
  });
}

/** At most this many open proposals are listed: 3 can be pending, and few are ever on their way. */
export const OPEN_PROPOSALS_LISTED = 10;

/**
 * The user's proposals not yet settled, newest first: pending and inside
 * their time, approved, or submitted (not yet finalized or failed). A page
 * that reloaded mid-send reads these to show the send where it is, and a
 * new send is refused while one is submitted.
 */
export async function listOpenProposals(db: Queryable, userId: string): Promise<Proposal[]> {
  const id = parseInput(UserId, userId);
  return guard(async () => {
    const rows = await db`
      select * from voxsol.proposals
      where user_id = ${id}
        and (
          status in ('approved', 'submitted')
          or (status = 'pending' and expires_at > voxsol.clock())
        )
      order by created_at desc, id desc
      limit ${OPEN_PROPOSALS_LISTED}
    `;
    return rows.map((row) => parseRow(ProposalRow, row));
  });
}

/** The approvals inbox: the user's pending proposals that have not expired, newest first. */
export async function listPendingProposals(db: Queryable, userId: string): Promise<Proposal[]> {
  const id = parseInput(UserId, userId);
  return guard(async () => {
    const rows = await db`
      select * from voxsol.proposals
      where user_id = ${id} and status = 'pending' and expires_at > voxsol.clock()
      order by created_at desc, id desc
    `;
    return rows.map((row) => parseRow(ProposalRow, row));
  });
}
