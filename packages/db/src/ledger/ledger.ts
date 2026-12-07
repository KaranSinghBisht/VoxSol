import { z } from 'zod';
import type { Queryable, Tx } from '../client.ts';
import { DbError, guard } from '../errors.ts';
import { Base58Signature, BaseUnits, Moment, parseInput, parseRow, UserId } from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import { NewLedgerEntry } from './ledger-input.ts';
import { LedgerEntryRow, type LedgerEntry } from './ledger-row.ts';

type EntryInput = z.output<typeof NewLedgerEntry>;

interface EntryFilter {
  readonly signature: string | null;
  readonly before: Date | null;
  readonly limit: number;
}

/**
 * The user's entries, newest first, each with its movements in order. The
 * movements are built as JSON with every number cast to text first, so no
 * amount passes through a JavaScript number.
 */
async function selectEntries(
  db: Queryable,
  userId: string,
  filter: EntryFilter,
): Promise<LedgerEntry[]> {
  const rows = await db`
    select e.*,
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'direction', m.direction, 'mint', m.mint, 'amount', m.amount::text,
          'usd_price', m.usd_price::text, 'fiat_value', m.fiat_value::text
        ) order by m.ordinal)
        from voxsol.ledger_movements m
        where m.entry_id = e.id and m.user_id = e.user_id
      ), '[]'::jsonb) as movements
    from voxsol.ledger_entries e
    where e.user_id = ${userId}
      and (${filter.signature}::text is null or e.signature = ${filter.signature})
      and (${filter.before}::timestamptz is null or e.created_at < ${filter.before})
    order by e.created_at desc, e.id desc
    limit ${filter.limit}
  `;
  return rows.map((row) => parseRow(LedgerEntryRow, row));
}

async function readEntry(db: Queryable, userId: string, signature: string): Promise<LedgerEntry> {
  const [entry] = await selectEntries(db, userId, { signature, before: null, limit: 1 });
  if (entry === undefined) throw new DbError('ledger_entry_not_found');
  return entry;
}

const ListOptions = z.strictObject({
  limit: z.int().min(1).max(100),
  /** Only entries created before this moment: pass the last entry's createdAt to page. */
  before: Moment.nullable().optional(),
});

/** The user's ledger, newest first, `limit` entries at a time. */
export async function listLedger(
  db: Queryable,
  userId: string,
  options: z.input<typeof ListOptions>,
): Promise<LedgerEntry[]> {
  const id = parseInput(UserId, userId);
  const { limit, before } = parseInput(ListOptions, options);
  return guard(() => selectEntries(db, id, { signature: null, before: before ?? null, limit }));
}

async function insertEntry(tx: Tx, userId: string, entry: EntryInput, now: Date) {
  const rows = await tx`
    insert into voxsol.ledger_entries (
      user_id, signature, kind, proposal_id, status, finalized_slot, fee_lamports,
      currency, usd_rate, created_at, status_changed_at
    ) values (
      ${userId}, ${entry.signature}, ${entry.kind}, ${entry.proposalId}, ${entry.status},
      ${entry.finalizedSlot}, ${entry.feeLamports}, ${entry.valuation?.currency ?? null},
      ${entry.valuation?.usdRate ?? null}, ${now}, ${now}
    )
    on conflict (user_id, signature) do nothing
    returning id
  `;
  return rows[0] === undefined ? null : parseRow(z.object({ id: z.string() }), rows[0]).id;
}

/**
 * Records a swap, send or receive with its token movements. A signature
 * this user already has is not recorded again: the result says
 * `created: false` and carries the entry as first written, so a retry is
 * harmless. proposal_not_found if proposalId is not one of this user's.
 */
export async function recordLedgerEntry(
  db: Queryable,
  userId: string,
  entry: NewLedgerEntry,
  now: Date,
): Promise<{ readonly created: boolean; readonly entry: LedgerEntry }> {
  const id = parseInput(UserId, userId);
  const input = parseInput(NewLedgerEntry, entry);
  const at = parseInput(Moment, now);
  return guard(() =>
    inTransaction(db, async (tx) => {
      const entryId = await insertEntry(tx, id, input, at);
      if (entryId === null)
        return { created: false, entry: await readEntry(tx, id, input.signature) };
      for (const [ordinal, movement] of input.movements.entries()) {
        await tx`
          insert into voxsol.ledger_movements
            (entry_id, user_id, ordinal, direction, mint, amount, usd_price, fiat_value)
          values (
            ${entryId}, ${id}, ${ordinal}, ${movement.direction}, ${movement.mint},
            ${movement.amount}, ${movement.usdPrice}, ${movement.fiatValue}
          )
        `;
      }
      return { created: true, entry: await readEntry(tx, id, input.signature) };
    }),
  );
}

/** One of the user's entries by transaction signature, or null. */
export async function getLedgerEntry(
  db: Queryable,
  userId: string,
  signature: string,
): Promise<LedgerEntry | null> {
  const id = parseInput(UserId, userId);
  const sig = parseInput(Base58Signature, signature);
  return guard(async () => {
    try {
      return await readEntry(db, id, sig);
    } catch (error) {
      if (error instanceof DbError && error.code === 'ledger_entry_not_found') return null;
      throw error;
    }
  });
}

/** submitted to finalized, in this slot. The database refuses any other move (invalid_transition). */
export async function markLedgerFinalized(
  db: Queryable,
  userId: string,
  signature: string,
  slot: string,
  now: Date,
): Promise<LedgerEntry> {
  const id = parseInput(UserId, userId);
  const sig = parseInput(Base58Signature, signature);
  const finalizedSlot = parseInput(BaseUnits, slot);
  const at = parseInput(Moment, now);
  return guard(async () => {
    const rows = await db`
      update voxsol.ledger_entries
      set status = 'finalized', finalized_slot = ${finalizedSlot}, status_changed_at = ${at}
      where user_id = ${id} and signature = ${sig}
      returning id
    `;
    if (rows.length === 0) throw new DbError('ledger_entry_not_found');
    return readEntry(db, id, sig);
  });
}

/** submitted to failed. The database refuses any other move (invalid_transition). */
export async function markLedgerFailed(
  db: Queryable,
  userId: string,
  signature: string,
  now: Date,
): Promise<LedgerEntry> {
  const id = parseInput(UserId, userId);
  const sig = parseInput(Base58Signature, signature);
  const at = parseInput(Moment, now);
  return guard(async () => {
    const rows = await db`
      update voxsol.ledger_entries set status = 'failed', status_changed_at = ${at}
      where user_id = ${id} and signature = ${sig}
      returning id
    `;
    if (rows.length === 0) throw new DbError('ledger_entry_not_found');
    return readEntry(db, id, sig);
  });
}
