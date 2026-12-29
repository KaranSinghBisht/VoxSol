import * as z from 'zod';
import type { Queryable } from '../client.ts';
import { guard } from '../errors.ts';
import { parseInput, parseRow, UserId } from '../schemas.ts';
import { maxUnits, SPEND_KINDS } from './spend-rules.ts';

/** One paid call to reserve for: a kind and a number of the provider's own units. */
export const SpendRequest = z
  .strictObject({
    kind: z.enum(SPEND_KINDS),
    /** Whole seconds of audio (rounded up), characters, or tokens; at least 1, at most the kind's cap. */
    units: z.number().int().min(1),
  })
  .refine((request) => request.units <= maxUnits(request.kind), { path: ['units'] });
export type SpendRequest = z.input<typeof SpendRequest>;

/** A reservation's ID, as the database numbers calls. */
const CallId = z.string().regex(/^[1-9][0-9]{0,18}$/);

/** A count of micro-rupees as postgres.js returns a bigint: a decimal string, read as a safe integer. */
const MicroRupees = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,15})$/)
  .transform(Number);

/**
 * What a reservation came to. `reserved`: the call may run, and must be
 * settled with `callId` afterwards. `daily_limit` or `monthly_budget`: it
 * may not, and nothing was written. `cost` is what it was priced at.
 */
export type SpendReservation =
  | { readonly outcome: 'reserved'; readonly callId: string; readonly cost: number }
  | { readonly outcome: 'daily_limit' | 'monthly_budget'; readonly cost: number };

const ReservationRow = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('reserved'), call_id: CallId, cost: MicroRupees }),
  z.object({
    outcome: z.enum(['daily_limit', 'monthly_budget']),
    call_id: z.null(),
    cost: MicroRupees,
  }),
]);

/**
 * Reserves what the call can cost at most, for the user, before the call is
 * made (migrations/0015_spend_guard.sql): the database prices the units by
 * its compiled rules and adds them to the user's day and the app's month
 * under both rows' locks, or refuses with the limit it would pass. Call it
 * on the pool, not inside a longer transaction: the reservation must commit
 * before the paid call starts, and its locks must not wait on that call.
 * An unknown kind, or units outside 1 to the kind's cap, is invalid_input.
 */
export async function reserveSpend(
  db: Queryable,
  userId: string,
  request: SpendRequest,
): Promise<SpendReservation> {
  const id = parseInput(UserId, userId);
  const input = parseInput(SpendRequest, request);
  return guard(async () => {
    const rows = await db`
      select outcome, call_id, cost from voxsol.reserve_spend(${id}, ${input.kind}, ${input.units})
    `;
    const row = parseRow(ReservationRow, rows[0]);
    return row.outcome === 'reserved'
      ? { outcome: 'reserved', callId: row.call_id, cost: row.cost }
      : { outcome: row.outcome, cost: row.cost };
  });
}

/**
 * Settles a reserved call to the units it really used (0 when it was not
 * billed, at most what was reserved), giving the difference back to the day
 * and month it was reserved in. Returns the settled cost. A call settled
 * twice, another user's, or more units than reserved is invalid_input.
 */
export async function settleSpend(
  db: Queryable,
  userId: string,
  callId: string,
  actualUnits: number,
): Promise<number> {
  const id = parseInput(UserId, userId);
  const call = parseInput(CallId, callId);
  const units = parseInput(z.number().int().min(0), actualUnits);
  return guard(async () => {
    const rows = await db`select voxsol.settle_spend(${id}, ${call}, ${units}) as settled`;
    return parseRow(z.object({ settled: MicroRupees }), rows[0]).settled;
  });
}

/** Where the user and the app stand today: micro-rupees spent and the limits, by the database. */
export interface SpendStanding {
  readonly daySpent: number;
  readonly dailyLimit: number;
  readonly monthSpent: number;
  readonly monthlyBudget: number;
}

const StandingRow = z.object({
  day_spent: MicroRupees,
  daily_limit: MicroRupees,
  month_spent: MicroRupees,
  monthly_budget: MicroRupees,
});

/** What the user has spent today and the app this month (reserved and not given back), with the limits. */
export async function readSpendStanding(db: Queryable, userId: string): Promise<SpendStanding> {
  const id = parseInput(UserId, userId);
  return guard(async () => {
    const rows = await db`
      select
        coalesce((select d.spent from voxsol.spend_daily d
          where d.user_id = ${id} and d.day = p.day), 0)::text as day_spent,
        voxsol.spend_daily_limit()::text as daily_limit,
        coalesce((select m.spent from voxsol.spend_monthly m where m.month = p.month), 0)::text
          as month_spent,
        voxsol.spend_monthly_budget()::text as monthly_budget
      from voxsol.spend_period(voxsol.clock()) p
    `;
    const row = parseRow(StandingRow, rows[0]);
    return {
      daySpent: row.day_spent,
      dailyLimit: row.daily_limit,
      monthSpent: row.month_spent,
      monthlyBudget: row.monthly_budget,
    };
  });
}
