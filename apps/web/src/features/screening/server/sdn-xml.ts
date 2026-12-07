import 'server-only';
import { isSolanaAddress } from '@voxsol/intents/address';

/**
 * A parser for OFAC's SDN.XML, the full Specially Designated Nationals list
 * (https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.XML).
 * Checked against the file published 2 Dec 2026: 28.3 MB, 19,630 entries,
 * 1,082 digital currency addresses, 4 of them Solana.
 *
 * Each address is an <id> in an entry's <idList>:
 *
 *   <id>
 *     <uid>200100</uid>
 *     <idType>Digital Currency Address - SOL</idType>
 *     <idNumber>6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbWmr4U</idNumber>
 *   </id>
 *
 * The label names a currency, not a chain ("- USDC" and "- USDT" label
 * Ethereum and Tron addresses too), so every digital currency address that is
 * a valid Solana address counts, whatever its label. Addresses of other
 * chains never decode to 32 bytes of base58 and are left out.
 *
 * The file is machine-written to a fixed schema, so a scan for these few
 * elements is enough; no general XML parser is needed. Wholeness is checked
 * three ways: the root closes, the header has a publication date, and the
 * number of entries equals the header's Record_Count.
 */

const DIGITAL_CURRENCY_LABEL = 'Digital Currency Address - ';
const SOLANA_LABEL = `${DIGITAL_CURRENCY_LABEL}SOL`;

const ROOT_OPEN = '<sdnList';
const ROOT_CLOSE = '</sdnList>';
const ENTRY_OPEN = '<sdnEntry>';
/** MM/DD/YYYY, as OFAC writes it. */
const PUBLISH_DATE = /<Publish_Date>(\d{2})\/(\d{2})\/(\d{4})<\/Publish_Date>/;
const RECORD_COUNT = /<Record_Count>(\d{1,9})<\/Record_Count>/;
const ID_BLOCK = /<id>([\s\S]*?)<\/id>/g;
const ID_TYPE = /<idType>([^<]*)<\/idType>/;
const ID_NUMBER = /<idNumber>([^<]*)<\/idNumber>/;

/** Why a download is not a whole SDN.XML. */
export type SdnParseProblem =
  'not_sdn_xml' | 'truncated' | 'no_publish_date' | 'no_record_count' | 'count_mismatch';

/** What the file says, before it is accepted as the new list (refresh.ts). */
export interface ParsedSdn {
  readonly publishedOn: string;
  readonly recordCount: number;
  readonly digitalCurrencyAddressCount: number;
  readonly solanaAddresses: readonly string[];
  readonly unreadableSolanaIds: number;
}

export type SdnParseResult =
  | { readonly ok: true; readonly sdn: ParsedSdn }
  | { readonly ok: false; readonly problem: SdnParseProblem };

/** Reads SDN.XML, or says why the text isn't a whole one. */
export function parseSdnXml(xml: string): SdnParseResult {
  if (!xml.includes(ROOT_OPEN)) return failed('not_sdn_xml');
  if (!xml.trimEnd().endsWith(ROOT_CLOSE)) return failed('truncated');
  const publishedOn = publishDate(xml);
  if (publishedOn === null) return failed('no_publish_date');
  const recordCount = RECORD_COUNT.exec(xml)?.[1];
  if (recordCount === undefined) return failed('no_record_count');
  if (countOccurrences(xml, ENTRY_OPEN) !== Number(recordCount)) return failed('count_mismatch');
  return { ok: true, sdn: { publishedOn, recordCount: Number(recordCount), ...addresses(xml) } };
}

function failed(problem: SdnParseProblem): SdnParseResult {
  return { ok: false, problem };
}

/** The header's date as YYYY-MM-DD, or null unless it is a real calendar date. */
function publishDate(xml: string): string | null {
  const match = PUBLISH_DATE.exec(xml);
  if (match === null) return null;
  const [, month = '', day = '', year = ''] = match;
  const iso = `${year}-${month}-${day}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(iso) ? iso : null;
}

function countOccurrences(text: string, needle: string): number {
  let count = 0;
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) {
    count += 1;
  }
  return count;
}

type AddressStats = Pick<
  ParsedSdn,
  'digitalCurrencyAddressCount' | 'solanaAddresses' | 'unreadableSolanaIds'
>;

/** Every digital currency address, then the Solana ones among them, deduplicated and sorted. */
function addresses(xml: string): AddressStats {
  let digitalCurrencyAddressCount = 0;
  let unreadableSolanaIds = 0;
  const solana = new Set<string>();
  for (const [, block = ''] of xml.matchAll(ID_BLOCK)) {
    const type = ID_TYPE.exec(block)?.[1]?.trim() ?? '';
    if (!type.startsWith(DIGITAL_CURRENCY_LABEL)) continue;
    digitalCurrencyAddressCount += 1;
    const value = ID_NUMBER.exec(block)?.[1]?.trim() ?? '';
    if (isSolanaAddress(value)) solana.add(value);
    else if (type === SOLANA_LABEL) unreadableSolanaIds += 1;
  }
  return {
    digitalCurrencyAddressCount,
    solanaAddresses: [...solana].sort(),
    unreadableSolanaIds,
  };
}
