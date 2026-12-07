import { z } from 'zod';
import type { Queryable, Tx } from '../client.ts';
import { DbError, guard } from '../errors.ts';
import { Moment, parseInput, parseRow, RowId, UserId } from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import { NewProposal, PROPOSAL_LIFETIME_MS } from './proposal-input.ts';
import { ProposalRow, type Proposal } from './proposal-row.ts';

type ProposalInput = z.output<typeof NewProposal>;

/** The address of one of this user's own contacts, locked so it can't be removed mid-insert. */
async function contactAddress(tx: Tx, userId: string, contactId: string): Promise<string> {
  const rows = await tx`
    select address from voxsol.contacts
    where id = ${contactId} and user_id = ${userId} and removed_at is null
    for share
  `;
  if (rows[0] === undefined) throw new DbError('contact_not_found');
  return parseRow(z.object({ address: z.string() }), rows[0]).address;
}

async function insertProposal(
  tx: Tx,
  userId: string,
  input: ProposalInput,
  now: Date,
): Promise<Proposal> {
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
      max_fee_lamports, unsigned_transaction, rebuild,
      created_at, expires_at, status_changed_at
    ) values (
      ${userId}, ${input.source}, ${bounds.kind}, ${tx.json(input.intent)},
      ${input.language}, ${input.previewText}, ${input.previewSpeech},
      ${bounds.inputMint}, ${bounds.inputAmount}, ${swap?.outputMint ?? null},
      ${swap?.minOutputAmount ?? null}, ${send?.contactId ?? null}, ${recipient},
      ${bounds.maxFeeLamports}, ${input.unsignedTransaction}, ${rebuild},
      ${now}, ${new Date(now.getTime() + PROPOSAL_LIFETIME_MS)}, ${now}
    )
    returning *
  `;
  return parseRow(ProposalRow, rows[0]);
}

/**
 * Puts a proposal in the user's approvals inbox, pending for 10 minutes.
 * Overdue pending proposals are expired first. The database refuses a 4th
 * pending proposal (proposal_limit_pending) and an 11th in an hour
 * (proposal_limit_hourly). A send must name one of the user's own contacts
 * that is not removed (contact_not_found); its address is copied from there.
 */
export async function createProposal(
  db: Queryable,
  userId: string,
  proposal: NewProposal,
  now: Date,
): Promise<Proposal> {
  const id = parseInput(UserId, userId);
  const input = parseInput(NewProposal, proposal);
  const at = parseInput(Moment, now);
  return guard(() =>
    inTransaction(db, async (tx) => {
      await expireOverdue(tx, id, at);
      return insertProposal(tx, id, input, at);
    }),
  );
}

async function expireOverdue(db: Queryable, userId: string, now: Date): Promise<number> {
  const rows = await db`
    update voxsol.proposals set status = 'expired', status_changed_at = ${now}
    where user_id = ${userId} and status = 'pending' and expires_at <= ${now}
    returning id
  `;
  return rows.length;
}

/** Marks the user's pending proposals whose 10 minutes are up as expired. Returns how many. */
export async function expireOverdueProposals(
  db: Queryable,
  userId: string,
  now: Date,
): Promise<number> {
  const id = parseInput(UserId, userId);
  const at = parseInput(Moment, now);
  return guard(() => expireOverdue(db, id, at));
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

/** The approvals inbox: the user's pending proposals that have not expired, newest first. */
export async function listPendingProposals(
  db: Queryable,
  userId: string,
  now: Date,
): Promise<Proposal[]> {
  const id = parseInput(UserId, userId);
  const at = parseInput(Moment, now);
  return guard(async () => {
    const rows = await db`
      select * from voxsol.proposals
      where user_id = ${id} and status = 'pending' and expires_at > ${at}
      order by created_at desc, id
    `;
    return rows.map((row) => parseRow(ProposalRow, row));
  });
}
