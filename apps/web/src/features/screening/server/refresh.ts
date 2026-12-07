import 'server-only';
import { TOKEN_SYMBOLS, TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import type { LogValue } from '@/observability/server-log';
import { parseStoredList, type SanctionsList, type SanctionsListStore } from '../sanctions-list';
import { judgeDownload, type AcceptanceProblem } from './acceptance';
import type { DownloadStamp, Fetch } from './download';
import { fetchSdnList, SDN_ZIP_URL, type FetchProblem } from './fetch-list';

/**
 * Why a refresh kept the last good list. Each leaves the stored list as it
 * was; it keeps serving until it is MAX_LIST_AGE_MS old (screen.ts).
 * - store_unavailable: the store couldn't be read
 * - stored_list_damaged: the store holds something that isn't a valid list;
 *   a person must look before anything replaces it
 * - store_write_failed: the new list passed every check but couldn't be saved
 * - the download, parse and cross-check problems of fetch-list.ts
 * - the acceptance problems of acceptance.ts
 */
export type RefreshProblem =
  | 'store_unavailable'
  | 'stored_list_damaged'
  | 'store_write_failed'
  | FetchProblem
  | AcceptanceProblem;

export type RefreshOutcome =
  | {
      /** `updated` when the content changed, `unchanged` when the same list was confirmed current. */
      readonly status: 'updated' | 'unchanged';
      readonly list: SanctionsList;
      /** Beta tokens whose mint is on the list. Any at all needs a person to look at once. */
      readonly listedMints: readonly TokenSymbol[];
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
 * Downloads OFAC's SDN list, checks that it is whole and that no Solana key
 * in it escaped the parser, and replaces the stored list with it only if it
 * passes every check in acceptance.ts. On any failure the last good list
 * stays, untouched, and the outcome says why. Never throws for a download,
 * archive, parse or store problem: the caller logs the outcome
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
  if (stored !== null && lastGood === null) return keep('stored_list_damaged', null, null);

  const fetched = await fetchSdnList(deps.fetch ?? fetch, deps.url ?? SDN_ZIP_URL);
  if (!fetched.ok) return keep(fetched.problem, lastGood, fetched.download);
  const judged = judgeDownload(fetched.sdn, lastGood, deps.now());
  if (!judged.accept) return keep(judged.problem, lastGood, fetched.download);
  try {
    await deps.store.write(judged.list);
  } catch {
    return keep('store_write_failed', lastGood, fetched.download);
  }
  return {
    status: judged.changed ? 'updated' : 'unchanged',
    list: judged.list,
    listedMints: listedMints(judged.list),
    download: fetched.download,
  };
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
 * last good list, whatever the reason, and whenever a beta token's mint is
 * listed. Waiting for several failures would spend the 72 hours a list
 * stays usable.
 */
export function refreshNeedsAlert(outcome: RefreshOutcome): boolean {
  return outcome.status === 'kept_last_good' || outcome.listedMints.length > 0;
}

/** Fields for the refresh's log line: counts, dates and the file's stamp, never an address. */
export function refreshLogFields(outcome: RefreshOutcome): Record<string, LogValue> {
  const download = {
    alert: refreshNeedsAlert(outcome),
    downloadLastModified: outcome.download?.lastModified ?? null,
    downloadEtag: outcome.download?.etag ?? null,
  };
  if (outcome.status === 'kept_last_good') {
    return {
      status: outcome.status,
      problem: outcome.problem,
      lastGoodPublishedOn: outcome.lastGood?.publishedOn ?? null,
      lastGoodFetchedAt:
        outcome.lastGood === null ? null : new Date(outcome.lastGood.fetchedAt).toISOString(),
      ...download,
    };
  }
  return {
    status: outcome.status,
    publishedOn: outcome.list.publishedOn,
    recordCount: outcome.list.recordCount,
    digitalCurrencyAddresses: outcome.list.digitalCurrencyAddressCount,
    solanaAddresses: outcome.list.solanaAddresses.length,
    listedMints: outcome.listedMints.join(','),
    ...download,
  };
}
