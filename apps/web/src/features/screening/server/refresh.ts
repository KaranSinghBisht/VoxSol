import 'server-only';
import { TOKEN_SYMBOLS, TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import type { LogValue } from '@/observability/server-log';
import {
  parseStoredList,
  type ListWriteResult,
  type SanctionsList,
  type SanctionsListStore,
  type WarningsMemory,
} from '../sanctions-list';
import { judgeDownload, type AcceptanceProblem } from './acceptance';
import { unionOfKeys } from './document-keys';
import type { DownloadStamp, Fetch } from './download';
import {
  fetchSdnList,
  SDN_ZIP_URL,
  type CheckedSdn,
  type FetchProblem,
  type ReadingWarning,
} from './fetch-list';
import type { ParsedSdn } from './sdn-xml';
import { warningSignature } from './warning-signature';

/**
 * Why a refresh kept the last good list: the file couldn't be fetched, isn't
 * what it claims to be, or the store failed. Each leaves the stored list as
 * it was; it keeps serving until it is MAX_LIST_AGE_MS old (screen.ts).
 * - store_unavailable: the store couldn't be read
 * - store_write_failed: the new list passed every check but couldn't be saved
 * - the download and parse problems of fetch-list.ts
 * - the acceptance problems of acceptance.ts
 */
export type RefreshProblem =
  'store_unavailable' | 'store_write_failed' | FetchProblem | AcceptanceProblem;

/**
 * What a person must look at in a list that was stored all the same:
 * - keys_differ, unreadable_solana_ids: see fetch-list.ts
 * - listed_mint: a beta token's mint is on the list
 * - damaged_store_replaced: the store held something that wasn't a list, and
 *   this download, held to the first-list rules, replaced it
 * - keys_removed: an address on the last good list is not on this one. OFAC
 *   delists addresses too, but a person checks each one, since a parser
 *   that misses an address looks the same
 */
export type RefreshWarning =
  ReadingWarning | 'listed_mint' | 'damaged_store_replaced' | 'keys_removed';

export type RefreshOutcome =
  | {
      /** `updated` when the content changed, `unchanged` when the same list was confirmed current. */
      readonly status: 'updated' | 'unchanged';
      readonly list: SanctionsList;
      /** Beta tokens whose mint is on the list. */
      readonly listedMints: readonly TokenSymbol[];
      /** How many addresses of the last good list this one no longer has: a count, never which. */
      readonly keysRemoved: number;
      readonly warnings: readonly RefreshWarning[];
      /** Whether the store had already raised these same warnings about this same list. */
      readonly memory: WarningsMemory;
      readonly download: DownloadStamp;
    }
  | {
      /**
       * The download passed every check, but the store already holds a
       * newer list (a later publication, or the same one fetched later):
       * another refresh ran at the same time. Nothing was written.
       */
      readonly status: 'superseded';
      readonly list: SanctionsList;
      readonly download: DownloadStamp;
    }
  | {
      readonly status: 'kept_last_good';
      readonly problem: RefreshProblem;
      /** The list still in use, or null if there is none. */
      readonly lastGood: SanctionsList | null;
      /** What the server said about the file, or null when nothing was downloaded. */
      readonly download: DownloadStamp | null;
    };

export interface RefreshDeps {
  readonly store: SanctionsListStore;
  /** The clock, in milliseconds. Tests move it. */
  readonly now: () => number;
  readonly fetch?: Fetch;
  readonly url?: string;
}

/**
 * Downloads OFAC's SDN list, reads its Solana keys two ways (fetch-list.ts),
 * and replaces the stored list only if the file is whole and passes the
 * checks in acceptance.ts. A stored copy that doesn't read as a list counts
 * as none, so the first-list rules apply and a good download replaces it.
 * On any problem the last good list stays, untouched. Never throws for a
 * download, archive, parse or store problem: the caller logs the outcome
 * (refreshLogFields) and alerts when refreshNeedsAlert says so.
 */
export async function refreshSanctionsList(deps: RefreshDeps): Promise<RefreshOutcome> {
  let stored: unknown;
  try {
    stored = await deps.store.read();
  } catch {
    // The store's own error may quote a connection string: the problem name is enough.
    return keep('store_unavailable', null, null);
  }
  const lastGood = parseStoredList(stored);
  const damaged = stored !== null && lastGood === null;

  const fetched = await fetchSdnList(deps.fetch ?? fetch, deps.url ?? SDN_ZIP_URL);
  if (!fetched.ok) return keep(fetched.problem, lastGood, fetched.download);
  const judged = judgeDownload(keepingUnreadable(fetched.checked, lastGood), lastGood, deps.now());
  if (!judged.accept) return keep(judged.problem, lastGood, fetched.download);
  const found = findings(judged.list, lastGood, damaged, fetched.checked.warnings);
  const download = fetched.download;
  let written: ListWriteResult;
  try {
    // The list, its download stamp and its warnings land together or not at all.
    written = await deps.store.write(judged.list, { download, warnings: found.signature });
  } catch {
    return keep('store_write_failed', lastGood, download);
  }
  if (!written.written) return { status: 'superseded', list: judged.list, download };
  const status = judged.changed ? 'updated' : 'unchanged';
  const { mints, removed, warnings } = found;
  const memory = written.memory;
  return {
    status,
    list: judged.list,
    listedMints: mints,
    keysRemoved: removed,
    warnings,
    memory,
    download,
  };
}

/** What a person must look at in an accepted list, and its signature for the store's memory. */
function findings(
  list: SanctionsList,
  lastGood: SanctionsList | null,
  damaged: boolean,
  reading: readonly ReadingWarning[],
) {
  const mints = listedMints(list);
  const removed = keysRemoved(lastGood, list);
  const warnings: RefreshWarning[] = [
    ...reading,
    ...(mints.length > 0 ? (['listed_mint'] as const) : []),
    ...(damaged ? (['damaged_store_replaced'] as const) : []),
    ...(removed > 0 ? (['keys_removed'] as const) : []),
  ];
  return { mints, removed, warnings, signature: warningSignature(warnings, mints, removed, list) };
}

/** How many addresses of the last good list the new one lacks. None without a last good list. */
export function keysRemoved(lastGood: SanctionsList | null, list: SanctionsList): number {
  if (lastGood === null) return 0;
  const kept = new Set(list.solanaAddresses);
  return lastGood.solanaAddresses.filter((address) => !kept.has(address)).length;
}

/**
 * The parsed list, plus the last good list's addresses when the file has an
 * unreadable SOL address: whichever address turned unreadable stays blocked.
 * A delisting then waits until the file reads cleanly again.
 */
function keepingUnreadable(checked: CheckedSdn, lastGood: SanctionsList | null): ParsedSdn {
  if (lastGood === null || !checked.warnings.includes('unreadable_solana_ids')) return checked.sdn;
  const solanaAddresses = unionOfKeys(checked.sdn.solanaAddresses, lastGood.solanaAddresses);
  return { ...checked.sdn, solanaAddresses };
}

function keep(
  problem: RefreshProblem,
  lastGood: SanctionsList | null,
  download: DownloadStamp | null,
): RefreshOutcome {
  return { status: 'kept_last_good', problem, lastGood, download };
}

/** Beta token mints on the list. A mint is an address too, and OFAC has listed token contracts on other chains. */
export function listedMints(list: SanctionsList): TokenSymbol[] {
  const listed = new Set(list.solanaAddresses);
  return TOKEN_SYMBOLS.filter((symbol) => listed.has(TOKENS[symbol].mint));
}

/**
 * Whether a person must be told, now: on the first refresh that kept the
 * last good list, whatever the reason, and on any warning about a list that
 * was stored. Waiting for several failures would spend the 72 hours a list
 * stays usable.
 */
export function refreshNeedsAlert(outcome: RefreshOutcome): boolean {
  if (outcome.status === 'superseded') return false;
  return outcome.status === 'kept_last_good' || outcome.warnings.length > 0;
}

/** Fields for the refresh's log line: counts, dates and the file's stamp, never an address. */
export function refreshLogFields(outcome: RefreshOutcome): Record<string, LogValue> {
  const common = {
    alert: refreshNeedsAlert(outcome),
    downloadLastModified: outcome.download?.lastModified ?? null,
    downloadEtag: outcome.download?.etag ?? null,
  };
  if (outcome.status === 'superseded') {
    return { status: outcome.status, publishedOn: outcome.list.publishedOn, ...common };
  }
  if (outcome.status === 'kept_last_good') {
    return {
      status: outcome.status,
      problem: outcome.problem,
      lastGoodPublishedOn: outcome.lastGood?.publishedOn ?? null,
      lastGoodFetchedAt:
        outcome.lastGood === null ? null : new Date(outcome.lastGood.fetchedAt).toISOString(),
      ...common,
    };
  }
  return {
    status: outcome.status,
    publishedOn: outcome.list.publishedOn,
    recordCount: outcome.list.recordCount,
    digitalCurrencyAddresses: outcome.list.digitalCurrencyAddressCount,
    solanaAddresses: outcome.list.solanaAddresses.length,
    listedMints: outcome.listedMints.join(','),
    keysRemoved: outcome.keysRemoved,
    warnings: outcome.warnings.join(','),
    memory: outcome.memory,
    ...common,
  };
}
