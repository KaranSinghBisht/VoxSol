import { z } from 'zod';
import type { Queryable } from '../client.ts';
import { guard } from '../errors.ts';
import { BaseUnits, parseInput, parseRow, RowId, UserId } from '../schemas.ts';

/** How many transactions one send proposal may be issued. The database enforces it too. */
export const ISSUED_PER_PROPOSAL_LIMIT = 20;

/**
 * A transaction the server issued for a send proposal: the SHA-256 of its
 * message bytes in lowercase hex, the last block height it can land at, and
 * the fee and deposit its simulation showed. Amounts are base units as
 * decimal strings.
 */
export const NewIssuedTransaction = z.strictObject({
  messageHash: z.string().regex(/^[0-9a-f]{64}$/),
  lastValidBlockHeight: BaseUnits,
  networkFee: BaseUnits,
  accountDeposit: BaseUnits,
});

export type NewIssuedTransaction = z.input<typeof NewIssuedTransaction>;

const IssuedRow = z
  .object({
    message_hash: z.string(),
    last_valid_block_height: z.string(),
    network_fee: z.string(),
    account_deposit: z.string(),
    created_at: z.date(),
  })
  .transform((row) => ({
    messageHash: row.message_hash,
    lastValidBlockHeight: row.last_valid_block_height,
    networkFee: row.network_fee,
    accountDeposit: row.account_deposit,
    createdAt: row.created_at,
  }));

export type IssuedTransaction = z.output<typeof IssuedRow>;

/**
 * Records a transaction issued for one of the user's send proposals. The
 * database checks, under the proposal's row lock, that it is a send, pending
 * and inside its 10 minutes (invalid_transition, proposal_expired), that it
 * has fewer than 20 already and that the hash is new for it (both
 * conflict); a proposal that isn't the user's is proposal_not_found. On a
 * pool this commits before it returns, so a caller that answers after it
 * never hands out a transaction submit would refuse; inside a transaction,
 * commit it before answering.
 */
export async function recordIssuedTransaction(
  db: Queryable,
  userId: string,
  proposalId: string,
  issued: NewIssuedTransaction,
): Promise<IssuedTransaction> {
  const id = parseInput(UserId, userId);
  const proposal = parseInput(RowId, proposalId);
  const input = parseInput(NewIssuedTransaction, issued);
  return guard(async () => {
    const rows = await db`
      insert into voxsol.issued_transactions (
        proposal_id, user_id, message_hash, last_valid_block_height, network_fee, account_deposit
      ) values (
        ${proposal}, ${id}, ${input.messageHash}, ${input.lastValidBlockHeight},
        ${input.networkFee}, ${input.accountDeposit}
      )
      returning message_hash, last_valid_block_height, network_fee, account_deposit, created_at
    `;
    return parseRow(IssuedRow, rows[0]);
  });
}

/** The transactions issued for one of the user's proposals, oldest first; none for another's. */
export async function listIssuedTransactions(
  db: Queryable,
  userId: string,
  proposalId: string,
): Promise<IssuedTransaction[]> {
  const id = parseInput(UserId, userId);
  const proposal = parseInput(RowId, proposalId);
  return guard(async () => {
    const rows = await db`
      select message_hash, last_valid_block_height, network_fee, account_deposit, created_at
      from voxsol.issued_transactions
      where proposal_id = ${proposal} and user_id = ${id}
      order by id
    `;
    return rows.map((row) => parseRow(IssuedRow, row));
  });
}
