import * as z from 'zod';
import type { Queryable } from '../client.ts';
import { guard } from '../errors.ts';
import { parseInput, parseRow, RowId, UserId } from '../schemas.ts';

const QuoteRow = z.object({
  message_hash: z.string().nullable(),
  quote_height: z.string().nullable(),
});

/**
 * Jupiter's last valid block height recorded on each simulation entry for
 * this proposal, keyed by the issued transaction's message hash. Rows
 * written before that field existed are absent from the map.
 */
export async function simulationQuoteHeights(
  db: Queryable,
  userId: string,
  proposalId: string,
): Promise<ReadonlyMap<string, string>> {
  const id = parseInput(UserId, userId);
  const proposal = parseInput(RowId, proposalId);
  return guard(async () => {
    const rows = await db`
      select data->>'messageHash' as message_hash,
             data->>'quoteLastValidBlockHeight' as quote_height
      from voxsol.audit_log
      where user_id = ${id} and proposal_id = ${proposal} and kind = 'simulation'
    `;
    const heights = new Map<string, string>();
    for (const row of rows) {
      const parsed = parseRow(QuoteRow, row);
      if (parsed.message_hash !== null && parsed.quote_height !== null) {
        heights.set(parsed.message_hash, parsed.quote_height);
      }
    }
    return heights;
  });
}
