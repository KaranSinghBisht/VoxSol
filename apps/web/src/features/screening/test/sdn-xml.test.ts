import { describe, expect, it } from 'vitest';
import { parseSdnXml, type SdnParseResult } from '../server/sdn-xml';
import { CUT_DIGITAL_CURRENCY_IDS, LISTED_SOLANA, SDN_CUT } from './sdn-fixture';

function parsed(result: SdnParseResult) {
  if (!result.ok) throw new Error(`expected a list, got ${result.problem}`);
  return result.sdn;
}

function problemOf(result: SdnParseResult) {
  return result.ok ? null : result.problem;
}

/** The fixture with one stretch of a real <id> replaced. */
function withId(original: string, replacement: string): string {
  if (!SDN_CUT.includes(original)) throw new Error('fixture changed: id not found');
  return SDN_CUT.replace(original, replacement);
}

const SHELBIT_SOL =
  '<idType>Digital Currency Address - SOL</idType>\r\n        <idNumber>6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbWmr4U</idNumber>';

const ZERO_WIDTH_SPACE = String.fromCodePoint(0x200b);

describe('parseSdnXml on a cut of the real file', () => {
  it('reads the publication date and the record count from the header', () => {
    const sdn = parsed(parseSdnXml(SDN_CUT));
    expect(sdn.publishedOn).toBe('2026-12-02');
    expect(sdn.recordCount).toBe(5);
  });

  it('keeps exactly the four Solana addresses, sorted', () => {
    expect(parsed(parseSdnXml(SDN_CUT)).solanaAddresses).toEqual(LISTED_SOLANA);
  });

  it('counts every digital currency address but ignores the other chains', () => {
    const sdn = parsed(parseSdnXml(SDN_CUT));
    expect(sdn.digitalCurrencyAddressCount).toBe(CUT_DIGITAL_CURRENCY_IDS);
    // Bitcoin (base58 and bech32), Ethereum, Tron, Litecoin, Dash, Zcash and Dogecoin are all in the cut.
    expect(sdn.solanaAddresses).toHaveLength(4);
    expect(sdn.unreadableSolanaIds).toBe(0);
  });

  it('reads the same list with LF line ends', () => {
    const lf = parsed(parseSdnXml(SDN_CUT.replaceAll('\r\n', '\n')));
    expect(lf.solanaAddresses).toEqual(LISTED_SOLANA);
    expect(lf.digitalCurrencyAddressCount).toBe(CUT_DIGITAL_CURRENCY_IDS);
    expect(lf.recordCount).toBe(5);
  });

  it('ignores ids that are not digital currency addresses', () => {
    // 43377's "Secondary sanctions risk" and 58287's website and registration number are ids too.
    const noAddresses = SDN_CUT.replaceAll('Digital Currency Address - ', 'Former Address - ');
    const sdn = parsed(parseSdnXml(noAddresses));
    expect(sdn.digitalCurrencyAddressCount).toBe(0);
    expect(sdn.solanaAddresses).toEqual([]);
  });
});

describe('parseSdnXml on malformed rows', () => {
  it('lists an address once when two entries carry it', () => {
    const duplicated = withId(
      '<idType>Digital Currency Address - TRX</idType>\r\n        <idNumber>TXN3hVukebhyYR31YPCYd7aJAvmUeXu1ab</idNumber>',
      SHELBIT_SOL,
    );
    const sdn = parsed(parseSdnXml(duplicated));
    expect(sdn.solanaAddresses).toEqual(LISTED_SOLANA);
    expect(sdn.digitalCurrencyAddressCount).toBe(CUT_DIGITAL_CURRENCY_IDS);
  });

  it('counts an address that is not a valid Solana key, labelled SOL, as unreadable', () => {
    const cutShort = withId(
      SHELBIT_SOL,
      SHELBIT_SOL.replace(
        '6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbWmr4U',
        '6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbW',
      ),
    );
    const sdn = parsed(parseSdnXml(cutShort));
    expect(sdn.solanaAddresses).not.toContain('6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbWmr4U');
    expect(sdn.solanaAddresses).toHaveLength(3);
    expect(sdn.unreadableSolanaIds).toBe(1);
  });

  it.each([
    ['an empty number', ''],
    ['an Ethereum address', '0xe05f529f5284d75624eba386cb716928c3b54a2a'],
  ])('treats a SOL row with %s as unreadable', (_label, value) => {
    const broken = withId(
      SHELBIT_SOL,
      SHELBIT_SOL.replace('6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbWmr4U', value),
    );
    expect(parsed(parseSdnXml(broken)).unreadableSolanaIds).toBe(1);
  });

  it('reads an address with a zero-width space inside, which no address has', () => {
    const hidden = withId(
      SHELBIT_SOL,
      SHELBIT_SOL.replace('xpQ972jCYF', `xpQ972${ZERO_WIDTH_SPACE}jCYF`),
    );
    const sdn = parsed(parseSdnXml(hidden));
    expect(sdn.solanaAddresses).toEqual(LISTED_SOLANA);
    expect(sdn.unreadableSolanaIds).toBe(0);
  });

  it('treats a SOL row with no number at all as unreadable', () => {
    const noNumber = withId(SHELBIT_SOL, '<idType>Digital Currency Address - SOL</idType>');
    expect(parsed(parseSdnXml(noNumber)).unreadableSolanaIds).toBe(1);
  });

  it('trims spaces around an address', () => {
    const padded = withId(
      SHELBIT_SOL,
      SHELBIT_SOL.replace('>6wjq', '>  6wjq').replace('mr4U<', 'mr4U\r\n<'),
    );
    expect(parsed(parseSdnXml(padded)).solanaAddresses).toEqual(LISTED_SOLANA);
  });

  it('keeps a Solana address under another currency label, since labels name currencies', () => {
    const relabelled = withId(SHELBIT_SOL, SHELBIT_SOL.replace(' - SOL<', ' - USDC<'));
    expect(parsed(parseSdnXml(relabelled)).solanaAddresses).toEqual(LISTED_SOLANA);
  });
});

describe('parseSdnXml refuses a file that is not whole', () => {
  it.each([
    ['in the middle of an entry', 0.5],
    ['just before the root closes', 0.999],
    ['after the header', 0.05],
  ])('refuses a download cut off %s', (_label, share) => {
    const cut = SDN_CUT.slice(0, Math.floor(SDN_CUT.length * share));
    expect(problemOf(parseSdnXml(cut))).toBe('truncated');
  });

  it('refuses a file whose entries are fewer than Record_Count', () => {
    const missingOne = SDN_CUT.replace(
      '<Record_Count>5</Record_Count>',
      '<Record_Count>6</Record_Count>',
    );
    expect(problemOf(parseSdnXml(missingOne))).toBe('count_mismatch');
  });

  it('refuses a file with an entry dropped from the middle', () => {
    const start = SDN_CUT.indexOf('  <sdnEntry>\r\n    <uid>57978</uid>');
    const end = SDN_CUT.indexOf('</sdnEntry>', start) + '</sdnEntry>\r\n'.length;
    expect(problemOf(parseSdnXml(SDN_CUT.slice(0, start) + SDN_CUT.slice(end)))).toBe(
      'count_mismatch',
    );
  });

  it.each([
    ['missing', SDN_CUT.replace(/<Publish_Date>[^<]*<\/Publish_Date>/, '')],
    ['not a calendar date', SDN_CUT.replace('12/02/2026', '02/30/2026')],
    ['written another way', SDN_CUT.replace('12/02/2026', '2026-12-02')],
  ])('refuses a publication date that is %s', (_label, xml) => {
    expect(problemOf(parseSdnXml(xml))).toBe('no_publish_date');
  });

  it('refuses a file without Record_Count', () => {
    const xml = SDN_CUT.replace(/<Record_Count>\d+<\/Record_Count>/, '');
    expect(problemOf(parseSdnXml(xml))).toBe('no_record_count');
  });

  it.each([
    ['an empty body', ''],
    ['an HTML error page', '<!doctype html><html><body>Service Unavailable</body></html>'],
    ['the delta file format', '<?xml version="1.0"?><sanctionsData></sanctionsData>'],
  ])('refuses %s', (_label, body) => {
    expect(problemOf(parseSdnXml(body))).toBe('not_sdn_xml');
  });
});
