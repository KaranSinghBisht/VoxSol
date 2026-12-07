import 'server-only';
import { documentSolanaKeys, sameKeys, unionOfKeys } from './document-keys';
import {
  DownloadError,
  downloadBytes,
  type DownloadProblem,
  type DownloadStamp,
  type Fetch,
} from './download';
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

/**
 * The only hosts the download may touch: OFAC's service, and the US
 * government storage it redirected to on 7 Dec 2026. A new storage host
 * fails the refresh with download_redirect_refused, so a person checks it
 * before it is trusted.
 */
export const OFAC_DOWNLOAD_HOSTS = [
  'sanctionslistservice.ofac.treas.gov',
  'wc2h-sls-prod-public-published.s3.us-gov-west-1.amazonaws.com',
] as const;

/** The file inside the zip, named as OFAC publishes it. */
export const SDN_FILE_NAME = 'SDN.XML';
/** About 13 times today's zip, so growth never breaks the refresh but a runaway answer does. */
export const MAX_ZIP_BYTES = 32 * 1024 * 1024;
/** About twice today's SDN.XML (28.3 MB). */
export const MAX_XML_BYTES = 64 * 1024 * 1024;
/** Well inside the 300 seconds a Vercel function may run on the free plan. */
export const DOWNLOAD_TIMEOUT_MS = 120_000;

/** Why a download can't become the list: it couldn't be fetched, or isn't a whole SDN.XML. */
export type FetchProblem =
  `download_${DownloadProblem}` | `zip_${ZipProblem}` | 'not_utf8' | SdnParseProblem;

/**
 * What a person must look at in a list that is still used:
 * - keys_differ: the parser and the text scan found different Solana keys;
 *   the list holds both, which only blocks more
 * - unreadable_solana_ids: an address labelled SOL isn't a valid key
 */
export type ReadingWarning = 'keys_differ' | 'unreadable_solana_ids';

export interface CheckedSdn {
  /** The parsed list, its Solana addresses the union of both readings. */
  readonly sdn: ParsedSdn;
  readonly warnings: readonly ReadingWarning[];
}

export type FetchedList =
  | { readonly ok: true; readonly checked: CheckedSdn; readonly download: DownloadStamp }
  | {
      readonly ok: false;
      readonly problem: FetchProblem;
      /** What the server said about the file, or null when nothing was downloaded. */
      readonly download: DownloadStamp | null;
    };

/** Downloads, unzips and parses SDN.XML, and cross-checks what the parser found. */
export async function fetchSdnList(fetchImpl: Fetch, url: string): Promise<FetchedList> {
  let archive: Uint8Array;
  let download: DownloadStamp;
  try {
    const result = await downloadBytes(url, {
      fetch: fetchImpl,
      allowedHosts: OFAC_DOWNLOAD_HOSTS,
      maxBytes: MAX_ZIP_BYTES,
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    archive = result.bytes;
    download = { lastModified: result.lastModified, etag: result.etag };
  } catch (error) {
    if (error instanceof DownloadError) {
      return { ok: false, problem: `download_${error.problem}`, download: null };
    }
    throw error;
  }
  const xml = unzipText(archive);
  if (typeof xml !== 'string') return { ok: false, problem: xml.problem, download };
  const checked = parseAndCrossCheck(xml);
  return typeof checked === 'string'
    ? { ok: false, problem: checked, download }
    : { ok: true, checked, download };
}

/**
 * The parsed list with the Solana keys of both readings, the parser's and
 * the text scan's, or the parse problem that makes the file unusable. A
 * difference between the readings, or an unreadable SOL address, is a
 * warning on a list that is still used: refusing it would stop every send
 * once the last good list is 72 hours old, while an extra key only blocks
 * more.
 */
export function parseAndCrossCheck(xml: string): CheckedSdn | SdnParseProblem {
  const parsed = parseSdnXml(xml);
  if (!parsed.ok) return parsed.problem;
  const inText = documentSolanaKeys(xml);
  const warnings: ReadingWarning[] = [];
  if (!sameKeys(inText, parsed.sdn.solanaAddresses)) warnings.push('keys_differ');
  if (parsed.sdn.unreadableSolanaIds > 0) warnings.push('unreadable_solana_ids');
  const solanaAddresses = unionOfKeys(parsed.sdn.solanaAddresses, inText);
  return { sdn: { ...parsed.sdn, solanaAddresses }, warnings };
}

/** The archive's one file as text. Invalid UTF-8 is refused, not patched with replacement marks. */
function unzipText(archive: Uint8Array): string | { readonly problem: FetchProblem } {
  let bytes: Uint8Array;
  try {
    bytes = readSingleFileZip(archive, { name: SDN_FILE_NAME, maxBytes: MAX_XML_BYTES }).bytes;
  } catch (error) {
    if (error instanceof ZipError) return { problem: `zip_${error.problem}` };
    throw error;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    if (error instanceof TypeError) return { problem: 'not_utf8' };
    throw error;
  }
}
