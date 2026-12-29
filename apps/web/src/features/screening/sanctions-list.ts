import 'server-only';
import { isSolanaAddress } from '@voxsol/intents/address';
import * as z from 'zod';
import type { DownloadStamp } from './server/download';

/**
 * The compact form of OFAC's SDN list that VoxSol keeps: only the Solana
 * addresses, with what is needed to tell whether the list is current and
 * whether a new download is whole. It is built from SDN.XML (server/sdn-xml.ts)
 * and kept in a store (Postgres or Redis), so screening never downloads it.
 */
export interface SanctionsList {
  /** OFAC's own publication date, from the file's Publish_Date, as YYYY-MM-DD. */
  readonly publishedOn: string;
  /**
   * When VoxSol last fetched this list from OFAC and found it current, in
   * milliseconds since the epoch. A refresh that finds the same publication
   * moves it forward. Freshness is judged by this, not by `publishedOn`:
   * OFAC can go a week or more without publishing.
   */
  readonly fetchedAt: number;
  /** SDN entries in the file (Record_Count, which the parser checks). */
  readonly recordCount: number;
  /** Digital currency addresses of every chain in the file. */
  readonly digitalCurrencyAddressCount: number;
  /**
   * The listed Solana addresses: sorted, without duplicates, each a valid
   * 32-byte key. A download with an unreadable SOL address, or whose text
   * holds a key the parser didn't find, is never stored (refresh.ts).
   */
  readonly solanaAddresses: readonly string[];
}

/** What is stored with an accepted list. */
export interface ListWrite {
  /** The download's Last-Modified and ETag, so a replay of an old file can be noticed. */
  readonly download: DownloadStamp;
  /** Its warnings, each with what it is about (server/warning-signature.ts). Never an address. */
  readonly warnings: readonly string[];
}

/**
 * Whether these warnings were already raised about this list:
 * - clear: no warnings
 * - new: different warnings, or a list whose content just changed
 * - reminder: the same warnings on the same list, last raised a week ago or more
 * - repeat: the same warnings on the same list, raised within the week
 * - no_list: a store with nothing to remember them on
 */
export type WarningsMemory = 'clear' | 'new' | 'reminder' | 'repeat' | 'no_list';

/** `written: false` when the store already holds a newer list, which it keeps. */
export type ListWriteResult =
  { readonly written: false } | { readonly written: true; readonly memory: WarningsMemory };

/**
 * Where the last good list lives. The refresh writes it; screening reads it.
 * `read` returns what was stored, unchecked: callers validate it with
 * parseStoredList, so a damaged or hand-edited copy can't pass for a list.
 */
export interface SanctionsListStore {
  /** The stored list, or null when there is none yet. */
  read(): Promise<unknown>;
  /**
   * Replaces the stored list, unless it holds a newer one, and records its
   * warnings, both at once. Called only with a list that passed every check
   * in refresh.ts.
   */
  write(list: SanctionsList, details: ListWrite): Promise<ListWriteResult>;
}

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Count = z.number().int().nonnegative();

const StoredList = z.object({
  publishedOn: IsoDate,
  fetchedAt: z.number().int().positive(),
  recordCount: Count,
  digitalCurrencyAddressCount: Count,
  solanaAddresses: z.array(z.string().refine(isSolanaAddress)).max(100_000),
});

/** A stored list, checked field by field, or null if it isn't one. */
export function parseStoredList(data: unknown): SanctionsList | null {
  const result = StoredList.safeParse(data);
  return result.success ? result.data : null;
}

/** How a load from the store went. */
export type ListLoad =
  | { readonly ok: true; readonly list: SanctionsList }
  | { readonly ok: false; readonly reason: 'no_list' | 'list_unavailable' };

/**
 * The stored list, ready for screening. A store that fails, or holds
 * something that isn't a valid list, gives `list_unavailable`; an empty
 * store gives `no_list`. Both make screening answer "cannot say".
 */
export async function loadSanctionsList(
  store: Pick<SanctionsListStore, 'read'>,
): Promise<ListLoad> {
  let stored: unknown;
  try {
    stored = await store.read();
  } catch {
    // The store's own error may quote a connection string: the reason is enough.
    return { ok: false, reason: 'list_unavailable' };
  }
  if (stored === null) return { ok: false, reason: 'no_list' };
  const list = parseStoredList(stored);
  return list === null ? { ok: false, reason: 'list_unavailable' } : { ok: true, list };
}
