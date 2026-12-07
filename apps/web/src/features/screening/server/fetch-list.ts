import 'server-only';
import { documentSolanaKeys, sameKeys } from './document-keys';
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

/**
 * Why a download can't become the list:
 * - unreadable_solana_ids: an address labelled SOL isn't a valid key
 * - cross_check_mismatch: the text holds a Solana key the parser didn't
 *   report, or the other way round (document-keys.ts)
 */
export type FetchProblem =
  | `download_${DownloadProblem}`
  | `zip_${ZipProblem}`
  | 'not_utf8'
  | SdnParseProblem
  | 'unreadable_solana_ids'
  | 'cross_check_mismatch';

export type FetchedList =
  | { readonly ok: true; readonly sdn: ParsedSdn; readonly download: DownloadStamp }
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
    : { ok: true, sdn: checked, download };
}

/**
 * The parsed list, or why it can't be used: a parse problem, an unreadable
 * SOL address, or a Solana key in the text that the parser didn't report
 * (or the other way round).
 */
export function parseAndCrossCheck(xml: string): ParsedSdn | FetchProblem {
  const parsed = parseSdnXml(xml);
  if (!parsed.ok) return parsed.problem;
  if (parsed.sdn.unreadableSolanaIds > 0) return 'unreadable_solana_ids';
  if (!sameKeys(documentSolanaKeys(xml), parsed.sdn.solanaAddresses)) {
    return 'cross_check_mismatch';
  }
  return parsed.sdn;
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
