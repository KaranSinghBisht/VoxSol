import 'server-only';
import { sanctionsListStore, type Queryable } from '@voxsol/db';
import { z } from 'zod';
import type { SanctionsListStore } from '../sanctions-list';
import type { RefreshWarning } from './refresh';

/**
 * The screening list's store on Postgres: @voxsol/db's one-row
 * sanctions_list table, whose checksum makes a damaged row read as
 * `{ damaged: true }`, which parseStoredList refuses, so screening answers
 * "cannot say" and the next good refresh replaces it.
 *
 * The download's Last-Modified and ETag are not stored with the list: the
 * screening interface's `write` takes the list alone, and the refresh logs
 * both on every run. The columns stay null until that interface carries them.
 */
export function postgresSanctionsStore(db: Queryable): SanctionsListStore {
  const store = sanctionsListStore(db);
  return {
    read: () => store.read(),
    write: (list) => store.write(list),
  };
}

/**
 * What the database remembers about the warnings last raised for the
 * stored list (migration 0009, voxsol.note_sanctions_warnings):
 * - clear: no warnings
 * - new: different warnings from the last ones raised: raise them
 * - reminder: the same warnings, raised 7 days ago or more: raise again
 * - repeat: the same warnings, raised less than 7 days ago: don't
 * - no_list: warnings, but no stored list to remember them on: raise them
 */
export type WarningsMemory = 'clear' | 'new' | 'reminder' | 'repeat' | 'no_list';

const MemoryRow = z.object({ memory: z.enum(['clear', 'new', 'reminder', 'repeat', 'no_list']) });

/**
 * Records a stored list's warnings and says whether to raise them, by the
 * database's clock, so a warning that stands alerts once and then once a
 * week, not on every run. Throws whatever the driver throws; the caller
 * treats that as "raise them" (sanctions-refresh-job.ts).
 */
export async function noteRefreshWarnings(
  db: Queryable,
  warnings: readonly RefreshWarning[],
): Promise<WarningsMemory> {
  const signature = [...new Set(warnings)].sort().join(',');
  const rows = await db`select voxsol.note_sanctions_warnings(${signature}) as memory`;
  return MemoryRow.parse(rows[0]).memory;
}
