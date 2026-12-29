import * as z from 'zod';
import type { Queryable, Tx } from '../client.ts';
import { DbError, guard } from '../errors.ts';
import {
  Base58Signature,
  BaseUnits,
  Moment,
  parseInput,
  parseRow,
  RowId,
  UserId,
} from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import { NewLedgerEntry } from './ledger-input.ts';
import { LedgerEntryRow, type LedgerEntry } from './ledger-row.ts';

type EntryInput = z.output<typeof NewLedgerEntry>;

/** Where a page of the ledger ends: the last entry's time and ID. */
const Cursor = z.strictObject({ createdAt: Moment, id: RowId });
export type LedgerCursor = z.input<typeof Cursor>;

interface EntryFilter {
  readonly signature: string | null;
  readonly before: z.output<typeof Cursor> | null;
  readonly limit: number;
}

/**
 * The user's entries, newest first, each with its movements in order. Ties
 * on time are broken by ID, so paging on (created_at, id) skips nothing.
 * The movements are built as JSON with every number cast to text first, so
 * no amount passes through a JavaScript number.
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
      and (${filter.before?.createdAt ?? null}::timestamptz is null
        or (e.created_at, e.id) < (${filter.before?.createdAt ?? null}, ${filter.before?.id ?? null}::uuid))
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
  /** Only entries after this one in the listing: pass the last entry's createdAt and id to page. */
  before: Cursor.nullable().optional(),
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

async function insertEntry(tx: Tx, userId: string, entry: EntryInput): Promise<string | null> {
  const rows = await tx`
    insert into voxsol.ledger_entries (
      user_id, signature, kind, proposal_id, status, finalized_slot, fee_lamports,
      currency, usd_rate
    ) values (
      ${userId}, ${entry.signature}, ${entry.kind}, ${entry.proposalId}, ${entry.status},
      ${entry.finalizedSlot}, ${entry.feeLamports}, ${entry.valuation?.currency ?? null},
      ${entry.valuation?.usdRate ?? null}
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
 * harmless. proposal_not_found if proposalId is not one of this user's
 * proposals of the same kind; conflict if that proposal is already recorded
 * under another signature. The caller must have checked on chain that the
 * transaction involves the user's verified wallet.
 */
export async function recordLedgerEntry(
  db: Queryable,
  userId: string,
  entry: NewLedgerEntry,
): Promise<{ readonly created: boolean; readonly entry: LedgerEntry }> {
  const id = parseInput(UserId, userId);
  const input = parseInput(NewLedgerEntry, entry);
  return guard(() =>
    inTransaction(db, async (tx) => {
      const entryId = await insertEntry(tx, id, input);
      if (entryId === null) {
        return { created: false, entry: await readEntry(tx, id, input.signature) };
      }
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
    const [entry] = await selectEntries(db, id, { signature: sig, before: null, limit: 1 });
    return entry ?? null;
  });
}

/** submitted to finalized, in this slot. The database refuses any other move (invalid_transition). */
export async function markLedgerFinalized(
  db: Queryable,
  userId: string,
  signature: string,
  slot: string,
): Promise<LedgerEntry> {
  const id = parseInput(UserId, userId);
  const sig = parseInput(Base58Signature, signature);
  const finalizedSlot = parseInput(BaseUnits, slot);
  return guard(async () => {
    const rows = await db`
      update voxsol.ledger_entries set status = 'finalized', finalized_slot = ${finalizedSlot}
      where user_id = ${id} and signature = ${sig}
      returning id
    `;
    if (rows.length === 0) throw new DbError('ledger_entry_not_found');
    return readEntry(db, id, sig);
  });
}

/**
 * submitted to failed. `landedSlot` is the slot a transaction that landed
 * and failed was finalized in: it paid its network fee, which the entry
 * keeps. Null for one that never landed: it paid nothing, and the fee is
 * recorded as 0 (migration 0012). The database refuses any other move
 * (invalid_transition).
 */
export async function markLedgerFailed(
  db: Queryable,
  userId: string,
  signature: string,
  landedSlot: string | null,
): Promise<LedgerEntry> {
  const id = parseInput(UserId, userId);
  const sig = parseInput(Base58Signature, signature);
  const slot = landedSlot === null ? null : parseInput(BaseUnits, landedSlot);
  return guard(async () => {
    const rows =
      slot === null
        ? await db`
            update voxsol.ledger_entries set status = 'failed', fee_lamports = 0
            where user_id = ${id} and signature = ${sig}
            returning id
          `
        : await db`
            update voxsol.ledger_entries set status = 'failed', finalized_slot = ${slot}
            where user_id = ${id} and signature = ${sig}
            returning id
          `;
    if (rows.length === 0) throw new DbError('ledger_entry_not_found');
    return readEntry(db, id, sig);
  });
}
