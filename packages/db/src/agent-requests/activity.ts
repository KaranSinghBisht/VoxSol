import * as z from 'zod';
import type { Queryable } from '../client.ts';
import { guard } from '../errors.ts';
import { parseInput, parseRow, PositiveBaseUnits, SolanaAddress, UserId } from '../schemas.ts';
import { LEDGER_STATUSES } from '../ledger/ledger-input.ts';

const Movement = z.object({
  direction: z.enum(['in', 'out']),
  mint: SolanaAddress,
  amount: PositiveBaseUnits,
});

/** A send or a swap from the user's own ledger. No signature and no full address. */
export const ActivityRow = z
  .object({
    kind: z.enum(['send', 'swap']),
    status: z.enum(LEDGER_STATUSES),
    created_at: z.date(),
    recipient_ending: z.string().length(4).nullable(),
    movements: z.array(Movement),
  })
  .transform((row) => ({
    kind: row.kind,
    status: row.status,
    createdAt: row.created_at,
    recipientEnding: row.recipient_ending,
    movements: row.movements,
  }));

export type AgentActivity = z.output<typeof ActivityRow>;

/**
 * The user's last 20 sends and swaps, newest first. Receives are left out
 * (those come from the chain, not from something the user asked). The
 * recipient is the address's last four characters.
 */
export async function listSendSwapActivity(
  db: Queryable,
  userId: string,
): Promise<AgentActivity[]> {
  const id = parseInput(UserId, userId);
  return guard(async () => {
    const rows = await db`
      select e.kind, e.status, e.created_at,
        case when p.recipient_address is null then null else right(p.recipient_address, 4) end
          as recipient_ending,
        coalesce((
          select jsonb_agg(jsonb_build_object(
            'direction', m.direction, 'mint', m.mint, 'amount', m.amount::text
          ) order by m.ordinal)
          from voxsol.ledger_movements m
          where m.entry_id = e.id and m.user_id = e.user_id
        ), '[]'::jsonb) as movements
      from voxsol.ledger_entries e
      left join voxsol.proposals p on p.id = e.proposal_id and p.user_id = e.user_id
      where e.user_id = ${id} and e.kind in ('send', 'swap')
      order by e.created_at desc, e.id desc
      limit 20
    `;
    return rows.map((row) => parseRow(ActivityRow, row));
  });
}
