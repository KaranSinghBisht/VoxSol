import { z } from 'zod';
import type { Queryable } from '../client.ts';
import { guard } from '../errors.ts';
import { BaseUnits, parseInput, parseRow, RowId, UserId } from '../schemas.ts';

/**
 * Where the server's search for a swap whose fee someone else paid has got
 * to (migration 0014, swap_searches): the slot the finalized chain was at
 * when it first saw the swap's life bound passed, which fixes the list of
 * the wallet's transactions to read, and how many of them it has read,
 * oldest first. Only ever moves forward.
 */
export interface SwapSearch {
  readonly upperSlot: string;
  readonly examined: number;
}

const Search = z.strictObject({ upperSlot: BaseUnits, examined: z.int().min(0).max(1_000_000) });

const SearchRow = z
  .object({ upper_slot: z.string(), examined: z.number() })
  .transform((row) => ({ upperSlot: row.upper_slot, examined: row.examined }));

/** The search for one of the user's swap proposals, or null before it began. */
export async function getSwapSearch(
  db: Queryable,
  userId: string,
  proposalId: string,
): Promise<SwapSearch | null> {
  const id = parseInput(UserId, userId);
  const proposal = parseInput(RowId, proposalId);
  return guard(async () => {
    const rows = await db`
      select upper_slot, examined from voxsol.swap_searches
      where proposal_id = ${proposal} and user_id = ${id}
    `;
    return rows[0] === undefined ? null : parseRow(SearchRow, rows[0]);
  });
}

/**
 * Records how far the search got: the first time with its upper slot, then
 * only `examined` moving forward (the database refuses anything else,
 * immutable). A proposal that isn't the user's fails on the foreign key.
 */
export async function saveSwapSearch(
  db: Queryable,
  userId: string,
  proposalId: string,
  search: SwapSearch,
): Promise<void> {
  const id = parseInput(UserId, userId);
  const proposal = parseInput(RowId, proposalId);
  const input = parseInput(Search, search);
  await guard(async () => {
    await db`
      insert into voxsol.swap_searches (proposal_id, user_id, upper_slot, examined)
      values (${proposal}, ${id}, ${input.upperSlot}, ${input.examined})
      on conflict (proposal_id) do update set examined = excluded.examined
      where voxsol.swap_searches.user_id = excluded.user_id
    `;
  });
}
