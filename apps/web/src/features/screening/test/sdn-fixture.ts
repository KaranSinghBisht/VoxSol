import { readFileSync } from 'node:fs';

/**
 * Five entries cut from OFAC's SDN.XML of 2 Dec 2026, with the file's own
 * header, namespace and CRLF line ends. Record_Count is set to the five kept
 * (19,630 in the full file), and the people's passports, birth dates, phone
 * numbers and emails were left out; every element kept is as published.
 *
 * - 36: no digital currency address at all
 * - 43377: Ethereum, Bitcoin, and one Ethereum address labelled both USDT and USDC
 * - 56360: one Solana address among Bitcoin, Ethereum and Tron ones
 * - 57978: two Solana addresses among Zcash, Dash, Litecoin and Dogecoin ones
 * - 58287: one Solana address and a bech32 Bitcoin address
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

/** The entry with no addresses, as published: used to build a list of any size. */
export function plainEntry(): string {
  const start = SDN_CUT.indexOf('  <sdnEntry>');
  const end = SDN_CUT.indexOf('</sdnEntry>', start) + '</sdnEntry>\r\n'.length;
  return SDN_CUT.slice(start, end);
}

/** The cut with `extra` copies of the entry without addresses added, and Record_Count to match. */
export function sdnWithExtraEntries(extra: number, base: string = SDN_CUT): string {
  const count = Number(/<Record_Count>(\d+)<\/Record_Count>/.exec(base)?.[1] ?? '0');
  const padded = base.replace('</sdnList>', `${plainEntry().repeat(extra)}</sdnList>`);
  return padded.replace(
    /<Record_Count>\d+<\/Record_Count>/,
    `<Record_Count>${String(count + extra)}</Record_Count>`,
  );
}
