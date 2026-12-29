import * as z from 'zod';
import type { Queryable } from '../client.ts';
import { guard } from '../errors.ts';
import { Base58Signature, parseInput, parseRow, RowId, UserId } from '../schemas.ts';

/**
 * Two reads for the Activity list (apps/web/src/features/activity): which
 * transactions read from the chain the user's ledger already has, and to
 * whom the user's sends went. Both are scoped to the user and take at most
 * ACTIVITY_LOOKUP_MAX items a call, so each call makes one bounded query.
 */

/** The most signatures or proposal IDs one lookup takes: as many as one RPC call returns. */
export const ACTIVITY_LOOKUP_MAX = 1_000;

const Signatures = z.array(Base58Signature).max(ACTIVITY_LOOKUP_MAX);
const ProposalIds = z.array(RowId).max(ACTIVITY_LOOKUP_MAX);

/**
 * Which of `signatures` this user's ledger has an entry for, in no
 * particular order. Another user's entry under the same signature (one
 * user's send is another's receive) is never among them.
 */
export async function ledgerSignaturesAmong(
  db: Queryable,
  userId: string,
  signatures: readonly string[],
): Promise<string[]> {
  const id = parseInput(UserId, userId);
  const wanted = parseInput(Signatures, signatures);
  if (wanted.length === 0) return [];
  return guard(async () => {
    const rows = await db`
      select signature from voxsol.ledger_entries
      where user_id = ${id} and signature = any(${wanted}::text[])
    `;
    return rows.map((row) => parseRow(z.object({ signature: z.string() }), row).signature);
  });
}

/** A send proposal of the user's, and the address it pays: its contact's, as stored. */
export interface SendRecipient {
  readonly proposalId: string;
  readonly recipientAddress: string;
}

const RecipientRow = z
  .object({ id: RowId, recipient_address: z.string() })
  .transform((row) => ({ proposalId: row.id, recipientAddress: row.recipient_address }));

/**
 * The recipient of each of these proposals that is one of this user's
 * sends. A swap, an unknown ID or another user's proposal is left out.
 */
export async function sendRecipients(
  db: Queryable,
  userId: string,
  proposalIds: readonly string[],
): Promise<SendRecipient[]> {
  const id = parseInput(UserId, userId);
  const wanted = parseInput(ProposalIds, proposalIds);
  if (wanted.length === 0) return [];
  return guard(async () => {
    const rows = await db`
      select id, recipient_address from voxsol.proposals
      where user_id = ${id} and kind = 'send' and id = any(${wanted}::uuid[])
    `;
    return rows.map((row) => parseRow(RecipientRow, row));
  });
}
