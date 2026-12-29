import * as z from 'zod';
import type { Queryable } from '../client.ts';
import { guard } from '../errors.ts';
import { BaseUnits, parseInput, parseRow, PositiveBaseUnits, RowId, UserId } from '../schemas.ts';

/** How many transactions one proposal may be issued. The database enforces it too. */
export const ISSUED_PER_PROPOSAL_LIMIT = 20;

/** Jupiter's request ID for an order: printable ASCII without spaces (migration 0014). */
const OrderRequestId = z.string().regex(/^[\x21-\x7e]{1,256}$/);

/**
 * A transaction the server issued for a send or swap proposal: the SHA-256
 * of its message bytes in lowercase hex, the last block height it can land
 * at, and the fee and deposit its simulation showed. A swap's also names
 * the Jupiter order it came from (`orderRequestId`, required for a swap and
 * refused for a send: migration 0014). Amounts are base units as decimal
 * strings.
 */
export const NewIssuedTransaction = z.strictObject({
  messageHash: z.string().regex(/^[0-9a-f]{64}$/),
  lastValidBlockHeight: BaseUnits,
  networkFee: BaseUnits,
  accountDeposit: BaseUnits,
  orderRequestId: OrderRequestId.nullable().optional(),
  /** A swap's: the minimum output its quote guarantees. With orderRequestId, or neither. */
  minOutputAmount: PositiveBaseUnits.nullable().optional(),
});

export type NewIssuedTransaction = z.input<typeof NewIssuedTransaction>;

const IssuedRow = z
  .object({
    message_hash: z.string(),
    last_valid_block_height: z.string(),
    network_fee: z.string(),
    account_deposit: z.string(),
    order_request_id: z.string().nullable(),
    min_output_amount: z.string().nullable(),
    created_at: z.date(),
  })
  .transform((row) => ({
    messageHash: row.message_hash,
    lastValidBlockHeight: row.last_valid_block_height,
    networkFee: row.network_fee,
    accountDeposit: row.account_deposit,
    orderRequestId: row.order_request_id,
    minOutputAmount: row.min_output_amount,
    createdAt: row.created_at,
  }));

export type IssuedTransaction = z.output<typeof IssuedRow>;

/**
 * Records a transaction issued for one of the user's proposals. The
 * database checks, under the proposal's row lock, that a swap's names its
 * order and a send's none (invalid_input), that it is pending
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
        proposal_id, user_id, message_hash, last_valid_block_height, network_fee, account_deposit,
        order_request_id, min_output_amount
      ) values (
        ${proposal}, ${id}, ${input.messageHash}, ${input.lastValidBlockHeight},
        ${input.networkFee}, ${input.accountDeposit}, ${input.orderRequestId ?? null},
        ${input.minOutputAmount ?? null}
      )
      returning message_hash, last_valid_block_height, network_fee, account_deposit,
        order_request_id, min_output_amount, created_at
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
      select message_hash, last_valid_block_height, network_fee, account_deposit,
        order_request_id, min_output_amount, created_at
      from voxsol.issued_transactions
      where proposal_id = ${proposal} and user_id = ${id}
      order by id
    `;
    return rows.map((row) => parseRow(IssuedRow, row));
  });
}
