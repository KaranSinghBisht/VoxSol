import 'server-only';
import { isSolanaAddress } from '@voxsol/intents/address';
import {
  closesWith,
  elementPattern,
  openTagPattern,
  stripInvisible,
  textContent,
} from './xml-text';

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
 * elements is enough (xml-text.ts tolerates prefixes, attributes, entities
 * and CDATA). Wholeness is checked three ways: the root closes, the header
 * has a publication date, and the entries number the header's Record_Count.
 * A pattern can still miss an address after a format change, so the list
 * also takes every key found in the text (document-keys.ts, fetch-list.ts).
 */

/** "Digital Currency Address - SOL", in any case and spacing; the ticker is group 1. */
const DIGITAL_CURRENCY_LABEL = /^digital currency address\s*-\s*(\S+)$/i;

const ROOT_OPEN = openTagPattern('sdnList');
const ENTRY_OPEN = openTagPattern('sdnEntry', 'g');
const PUBLISH_DATE = elementPattern('Publish_Date');
const RECORD_COUNT = elementPattern('Record_Count');
const ID_BLOCK = elementPattern('id', 'g');
const ID_TYPE = elementPattern('idType');
const ID_NUMBER = elementPattern('idNumber', 'g');
/** MM/DD/YYYY, as OFAC writes it. */
const US_DATE = /^(\d{2})\/(\d{2})\/(\d{4})$/;

/** Why a download is not a whole SDN.XML. */
export type SdnParseProblem =
  'not_sdn_xml' | 'truncated' | 'no_publish_date' | 'no_record_count' | 'count_mismatch';

/** What the file says, before it is accepted as the new list (refresh.ts). */
export interface ParsedSdn {
  readonly publishedOn: string;
  readonly recordCount: number;
  readonly digitalCurrencyAddressCount: number;
  readonly solanaAddresses: readonly string[];
  /**
   * Addresses labelled SOL that aren't valid Solana addresses (a typo or a
   * format change at OFAC). Each could be a sanctioned address VoxSol can't
   * match, so refresh.ts refuses a download with any.
   */
  readonly unreadableSolanaIds: number;
}

export type SdnParseResult =
  | { readonly ok: true; readonly sdn: ParsedSdn }
  | { readonly ok: false; readonly problem: SdnParseProblem };

/** Reads SDN.XML, or says why the text isn't a whole one. */
export function parseSdnXml(xml: string): SdnParseResult {
  if (!ROOT_OPEN.test(xml)) return failed('not_sdn_xml');
  if (!closesWith(xml, 'sdnList')) return failed('truncated');
  const publishedOn = publishDate(xml);
  if (publishedOn === null) return failed('no_publish_date');
  const recordCount = /^\d{1,9}$/.exec(elementText(xml, RECORD_COUNT).trim())?.[0];
  if (recordCount === undefined) return failed('no_record_count');
  const entries = Array.from(xml.matchAll(ENTRY_OPEN)).length;
  if (entries !== Number(recordCount)) return failed('count_mismatch');
  return { ok: true, sdn: { publishedOn, recordCount: Number(recordCount), ...addresses(xml) } };
}

function failed(problem: SdnParseProblem): SdnParseResult {
  return { ok: false, problem };
}

function elementText(xml: string, pattern: RegExp): string {
  const raw = pattern.exec(xml)?.[1];
  return raw === undefined ? '' : textContent(raw);
}

/** The header's date as YYYY-MM-DD, or null unless it is a real calendar date. */
function publishDate(xml: string): string | null {
  const match = US_DATE.exec(elementText(xml, PUBLISH_DATE).trim());
  if (match === null) return null;
  const [, month = '', day = '', year = ''] = match;
  const iso = `${year}-${month}-${day}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(iso) ? iso : null;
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
    const label = stripInvisible(elementText(block, ID_TYPE)).replace(/\s+/g, ' ').trim();
    const ticker = DIGITAL_CURRENCY_LABEL.exec(label)?.[1]?.toUpperCase();
    if (ticker === undefined) continue;
    digitalCurrencyAddressCount += 1;
    const value = idNumber(block);
    if (isSolanaAddress(value)) solana.add(value);
    else if (ticker === 'SOL') unreadableSolanaIds += 1;
  }
  return { digitalCurrencyAddressCount, solanaAddresses: [...solana].sort(), unreadableSolanaIds };
}

/**
 * The id's number with every space, line break and invisible formatting
 * character removed, none of which an address has. Should a value ever be
 * split over several <idNumber> elements, they are joined, so the address is
 * read whole or not at all.
 */
function idNumber(block: string): string {
  let value = '';
  for (const [, raw = ''] of block.matchAll(ID_NUMBER)) value += textContent(raw);
  return stripInvisible(value).replace(/\s+/g, '');
}
