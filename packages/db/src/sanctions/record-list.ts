import * as z from 'zod';
import type { Queryable, Tx } from '../client.ts';
import { guard } from '../errors.ts';
import { parseInput, parseRow } from '../schemas.ts';
import { inTransaction } from '../transaction.ts';
import {
  checksumOf,
  lockSanctionsList,
  readSanctionsList,
  SanctionsDownload,
  SanctionsListRecord,
  type StoredSanctionsList,
} from './sanctions-list.ts';

/**
 * One warning about a list: its name and up to two details saying what it
 * is about, so a different instance of the same warning reads as new:
 * "keys_differ", "listed_mint:USDC+USDT", "keys_removed:1:9f86d081884c7d65".
 * The same pattern the table's check uses (migration 0009).
 */
const WarningItem = z.string().regex(/^[a-z_]{1,32}(:[A-Za-z0-9+]{1,64}){0,2}$/);

const ListWrite = z.strictObject({
  download: SanctionsDownload,
  warnings: z.array(WarningItem).max(16),
});

/** What the refresh stores with a list: the download's headers and the warnings it raised. */
export type SanctionsListWrite = z.input<typeof ListWrite>;

/**
 * What the database remembers about the warnings (migration 0009,
 * voxsol.note_sanctions_warnings):
 * - clear: no warnings
 * - new: a different signature from the last one raised, or a list whose
 *   content just changed: raise them
 * - reminder: the same warnings on the same list, raised 7 days ago or more
 * - repeat: the same warnings on the same list, raised less than 7 days ago
 * - no_list: warnings with no list to remember them on (not reached here)
 */
export type WarningsMemory = 'clear' | 'new' | 'reminder' | 'repeat' | 'no_list';

/**
 * - written: false: the stored list is newer (a later publication, or the
 *   same one fetched later), so this one was not stored
 */
export type RecordedSanctionsList =
  { readonly written: false } | { readonly written: true; readonly memory: WarningsMemory };

const MemoryRow = z.object({ memory: z.enum(['clear', 'new', 'reminder', 'repeat', 'no_list']) });

function sameContent(a: SanctionsListRecord, b: SanctionsListRecord): boolean {
  return (
    a.publishedOn === b.publishedOn &&
    a.recordCount === b.recordCount &&
    a.digitalCurrencyAddressCount === b.digitalCurrencyAddressCount &&
    a.solanaAddresses.length === b.solanaAddresses.length &&
    a.solanaAddresses.every((address, i) => address === b.solanaAddresses[i])
  );
}

/**
 * Stores the list unless the stored one is newer, in SQL: the publication
 * date first, then the fetch time. A damaged row (`replaceAny`) is
 * replaced whatever its dates say. True when the row was written.
 */
async function upsertUnlessOlder(
  tx: Tx,
  record: SanctionsListRecord,
  download: SanctionsDownload,
  replaceAny: boolean,
): Promise<boolean> {
  const checksum = checksumOf(record, download);
  const rows = await tx`
    insert into voxsol.sanctions_list as l (
      published_on, fetched_at, record_count, digital_currency_address_count,
      solana_addresses, last_modified, etag, checksum
    ) values (
      ${record.publishedOn}::date, ${new Date(record.fetchedAt)}, ${record.recordCount},
      ${record.digitalCurrencyAddressCount}, ${record.solanaAddresses}::text[],
      ${download.lastModified}, ${download.etag}, ${checksum}
    )
    on conflict (id) do update set
      published_on = excluded.published_on, fetched_at = excluded.fetched_at,
      record_count = excluded.record_count,
      digital_currency_address_count = excluded.digital_currency_address_count,
      solana_addresses = excluded.solana_addresses, last_modified = excluded.last_modified,
      etag = excluded.etag, checksum = excluded.checksum, stored_at = voxsol.clock()
    where ${replaceAny}::boolean
      or (excluded.published_on, excluded.fetched_at) >= (l.published_on, l.fetched_at)
    returning 1 as written
  `;
  return rows.length === 1;
}

/** True when the content (not the fetch time or headers) differs from what was stored. */
function listChanged(previous: StoredSanctionsList, record: SanctionsListRecord): boolean {
  return previous.status !== 'ok' || !sameContent(previous.list, record);
}

const ClockRow = z.object({ now: z.date() });

/** The database's clock, in milliseconds: voxsol.clock(), as every other stored time. */
async function databaseNow(tx: Tx): Promise<number> {
  const rows = await tx`select voxsol.clock() as now`;
  return parseRow(ClockRow, rows[0]).now.getTime();
}

/**
 * Stores a list the screening refresh accepted, with its download headers,
 * and records its warnings, in one transaction: either both land or
 * neither. The row is locked first, so two refreshes at once take turns,
 * and an older list never replaces a newer one. The warnings memory starts
 * afresh whenever the list's content changes, so a warning about a new
 * list is always `new`.
 *
 * The fetch time stored is the database's clock, read under the lock, not
 * the caller's `fetchedAt`: a server whose clock runs ahead can't stamp a
 * list so far forward that later refreshes look older and are refused.
 * The checksum covers the time actually stored.
 */
export async function recordSanctionsList(
  db: Queryable,
  list: SanctionsListRecord,
  write: SanctionsListWrite,
): Promise<RecordedSanctionsList> {
  const record = parseInput(SanctionsListRecord, list);
  const { download, warnings } = parseInput(ListWrite, write);
  const signature = [...new Set(warnings)].sort().join(',');
  return guard(() =>
    inTransaction(db, async (tx): Promise<RecordedSanctionsList> => {
      const previous = await lockSanctionsList(tx);
      const replaceAny = previous.status === 'damaged';
      const stamped = { ...record, fetchedAt: await databaseNow(tx) };
      if (!(await upsertUnlessOlder(tx, stamped, download, replaceAny))) return { written: false };
      const changed = listChanged(previous, record);
      const rows = await tx`
        select voxsol.note_sanctions_warnings(${signature}, ${changed}) as memory
      `;
      return { written: true, memory: parseRow(MemoryRow, rows[0]).memory };
    }),
  );
}

/**
 * The store the screening refresh takes (its SanctionsListStore). `read`
 * gives the list, null when there is none, or `{ damaged: true }`, which
 * the screening code's parseStoredList refuses, so a damaged row reads as
 * "cannot say" and the next good refresh replaces it. `write` is
 * recordSanctionsList.
 */
export function sanctionsListStore(db: Queryable) {
  return {
    async read(): Promise<unknown> {
      const stored = await readSanctionsList(db);
      if (stored.status === 'none') return null;
      return stored.status === 'ok' ? stored.list : { damaged: true };
    },
    write(list: SanctionsListRecord, write: SanctionsListWrite): Promise<RecordedSanctionsList> {
      return recordSanctionsList(db, list, write);
    },
  };
}
