import 'server-only';
import { TOKEN_SYMBOLS, TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import type { LogValue } from '@/observability/server-log';
import { parseStoredList, type SanctionsList, type SanctionsListStore } from '../sanctions-list';
import { judgeDownload, type AcceptanceProblem } from './acceptance';
import { DownloadError, downloadBytes, type DownloadProblem, type Fetch } from './download';
import { parseSdnXml, type ParsedSdn, type SdnParseProblem } from './sdn-xml';
import { readSingleFileZip, ZipError, type ZipProblem } from './zip';

/**
 * SDN.XML, zipped: OFAC's Sanctions List Service redirects this address to
 * a signed download on its own storage. 2.5 MB on 2 Dec 2026, against 28 MB
 * for the XML itself, which took 97 seconds to download from India where
 * the zip took 7.
 */
export const SDN_ZIP_URL =
  'https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN_XML.ZIP';

/** About 13 times today's zip, so growth never breaks the refresh but a runaway answer does. */
export const MAX_ZIP_BYTES = 32 * 1024 * 1024;
/** About 9 times today's SDN.XML. A Vercel function on the free plan has 2 GB of memory. */
export const MAX_XML_BYTES = 256 * 1024 * 1024;
/** Well inside the 300 seconds a Vercel function may run on the free plan. */
export const DOWNLOAD_TIMEOUT_MS = 120_000;

/**
 * Why a refresh kept the last good list. Each leaves the stored list as it
 * was; it keeps serving until it is MAX_LIST_AGE_MS old (screen.ts).
 */
export type RefreshProblem =
  | 'store_unavailable'
  | `download_${DownloadProblem}`
  | `zip_${ZipProblem}`
  | 'not_utf8'
  | SdnParseProblem
  | AcceptanceProblem;

export type RefreshOutcome =
  | {
      /** `updated` when the content changed, `unchanged` when the same list was confirmed current. */
      readonly status: 'updated' | 'unchanged';
      readonly list: SanctionsList;
      /** Beta tokens whose mint is on the list. Any at all needs a person to look at once. */
      readonly listedMints: readonly TokenSymbol[];
    }
  | {
      readonly status: 'kept_last_good';
      readonly problem: RefreshProblem;
      /** The list still in use, or null if there has never been one. */
      readonly lastGood: SanctionsList | null;
    };

export interface RefreshDeps {
  readonly store: SanctionsListStore;
  /** The clock, in milliseconds. Tests move it. */
  readonly now: () => number;
  readonly fetch?: Fetch;
  readonly url?: string;
}

/**
 * Downloads OFAC's SDN list, checks that it is whole, and replaces the
 * stored list with it only if it passes every check in acceptance.ts. On any
 * failure the last good list stays, untouched, and the outcome says why.
 * Never throws for a download, archive, parse or store problem: the caller
 * logs the outcome (refreshLogFields) and alerts on anything but success.
 */
export async function refreshSanctionsList(deps: RefreshDeps): Promise<RefreshOutcome> {
  let lastGood: SanctionsList | null;
  try {
    // A stored copy that no longer reads as a list (damaged, or from an older
    // version of this shape) counts as none: screening already refuses it,
    // and a whole new list, held to the first-list minimum, replaces it.
    lastGood = parseStoredList(await deps.store.read());
  } catch {
    // The store's own error may quote a connection string: the problem name is enough.
    return keep('store_unavailable', null);
  }
  const parsed = await downloadAndParse(deps);
  if (typeof parsed === 'string') return keep(parsed, lastGood);
  const judged = judgeDownload(parsed, lastGood, deps.now());
  if (!judged.accept) return keep(judged.problem, lastGood);
  try {
    await deps.store.write(judged.list);
  } catch {
    return keep('store_unavailable', lastGood);
  }
  return {
    status: judged.changed ? 'updated' : 'unchanged',
    list: judged.list,
    listedMints: listedMints(judged.list),
  };
}

function keep(problem: RefreshProblem, lastGood: SanctionsList | null): RefreshOutcome {
  return { status: 'kept_last_good', problem, lastGood };
}

/** The parsed list, or the name of the first problem met on the way. */
async function downloadAndParse(deps: RefreshDeps): Promise<ParsedSdn | RefreshProblem> {
  let archive: Uint8Array;
  try {
    archive = await downloadBytes(deps.url ?? SDN_ZIP_URL, {
      fetch: deps.fetch ?? fetch,
      maxBytes: MAX_ZIP_BYTES,
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof DownloadError) return `download_${error.problem}`;
    throw error;
  }
  const xml = unzipText(archive);
  if (!xml.ok) return xml.problem;
  const result = parseSdnXml(xml.text);
  return result.ok ? result.sdn : result.problem;
}

type Unzipped =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly problem: RefreshProblem };

/** The archive's one file as text. Invalid UTF-8 is refused, not patched with replacement marks. */
function unzipText(archive: Uint8Array): Unzipped {
  let bytes: Uint8Array;
  try {
    bytes = readSingleFileZip(archive, MAX_XML_BYTES).bytes;
  } catch (error) {
    if (error instanceof ZipError) return { ok: false, problem: `zip_${error.problem}` };
    throw error;
  }
  try {
    return { ok: true, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
  } catch (error) {
    if (error instanceof TypeError) return { ok: false, problem: 'not_utf8' };
    throw error;
  }
}

/** Beta token mints on the list. A mint is an address too, and OFAC has listed token contracts on other chains. */
export function listedMints(list: SanctionsList): TokenSymbol[] {
  const listed = new Set(list.solanaAddresses);
  return TOKEN_SYMBOLS.filter((symbol) => listed.has(TOKENS[symbol].mint));
}

/** Fields for the refresh's log line: counts and dates, never an address. */
export function refreshLogFields(outcome: RefreshOutcome): Record<string, LogValue> {
  if (outcome.status === 'kept_last_good') {
    return {
      status: outcome.status,
      problem: outcome.problem,
      lastGoodPublishedOn: outcome.lastGood?.publishedOn ?? null,
      lastGoodFetchedAt:
        outcome.lastGood === null ? null : new Date(outcome.lastGood.fetchedAt).toISOString(),
    };
  }
  return {
    status: outcome.status,
    publishedOn: outcome.list.publishedOn,
    recordCount: outcome.list.recordCount,
    digitalCurrencyAddresses: outcome.list.digitalCurrencyAddressCount,
    solanaAddresses: outcome.list.solanaAddresses.length,
    unreadableSolanaIds: outcome.list.unreadableSolanaIds,
    listedMints: outcome.listedMints.join(','),
  };
}
