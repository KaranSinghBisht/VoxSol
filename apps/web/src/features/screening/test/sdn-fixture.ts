import { readFileSync } from 'node:fs';

/**
 * Five entries cut from OFAC's SDN.XML of 2 Dec 2026, with the file's own
 * header, namespace, element order and CRLF line ends. Record_Count is set
 * to the five kept (19,630 in the full file). The uids, programs and
 * digital currency addresses are as published. The three people's names and
 * the remark naming a fourth are replaced with placeholders (PERSON A to D),
 * and their passports, birth dates, nationalities, phone numbers and emails
 * left out. The two entities keep their published names.
 *
 * - 36: an entity with no digital currency address at all
 * - 43377: Ethereum, Bitcoin, and one Ethereum address labelled both USDT and USDC
 * - 56360: one Solana address among Bitcoin, Ethereum and Tron ones
 * - 57978: two Solana addresses among Zcash, Dash, Litecoin and Dogecoin ones
 * - 58287: an entity with one Solana address and a bech32 Bitcoin address
 */
export const SDN_CUT = readFileSync(new URL('fixtures/sdn-cut.xml', import.meta.url), 'utf8');

/** The four Solana addresses on the full list, all of them in the cut, sorted. */
export const LISTED_SOLANA = [
  '42RLPACwZPx3vYYmxSueqsogfynBDqXK298EDsNoyoHi',
  '6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbWmr4U',
  'Fc1EwQUZyTEagaDvA1utHXCcZNyG1x2PLt2DfNu1cJdH',
  'FuCC7GoYwt5TsNTjWL23Xx9UKCvC18chjMEFPL3vJDCC',
] as const;

/** Digital currency addresses of every chain in the cut, counting each <id>. */
export const CUT_DIGITAL_CURRENCY_IDS = 22;

/** Digital currency addresses in entry 43377, none of them Solana. */
const ADDRESSES_PER_COPY = 6;

/** One whole entry of the cut, by uid, as published. */
export function entry(uid: number): string {
  const start = SDN_CUT.indexOf(`  <sdnEntry>\r\n    <uid>${String(uid)}</uid>`);
  if (start < 0) throw new Error(`fixture changed: no entry ${String(uid)}`);
  const end = SDN_CUT.indexOf('</sdnEntry>', start) + '</sdnEntry>\r\n'.length;
  return SDN_CUT.slice(start, end);
}

export interface Growth {
  /** Copies of entry 36, which has no address. */
  readonly plain?: number;
  /** Copies of entry 43377, which has six addresses of other chains. */
  readonly withAddresses?: number;
}

/** `base` with copies of its own entries added before the root closes, and Record_Count to match. */
export function grownSdn(growth: Growth, base: string = SDN_CUT): string {
  const { plain = 0, withAddresses = 0 } = growth;
  const count = Number(/<Record_Count>(\d+)<\/Record_Count>/.exec(base)?.[1] ?? '0');
  const extra = entry(36).repeat(plain) + entry(43377).repeat(withAddresses);
  return base
    .replace('</sdnList>', `${extra}</sdnList>`)
    .replace(
      /<Record_Count>\d+<\/Record_Count>/,
      `<Record_Count>${String(count + plain + withAddresses)}</Record_Count>`,
    );
}

/**
 * The size of the real list: 19,630 entries and 1,102 digital currency
 * addresses (1,082 on 2 Dec 2026), with the same four Solana ones.
 */
export const FULL_SIZE: Required<Growth> = { plain: 19_445, withAddresses: 180 };
export const FULL_ADDRESS_COUNT = CUT_DIGITAL_CURRENCY_IDS + 180 * ADDRESSES_PER_COPY;
