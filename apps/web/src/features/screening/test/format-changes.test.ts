import { isSolanaAddress } from '@voxsol/intents/address';
import { describe, expect, it } from 'vitest';
import { documentSolanaKeys } from '../server/document-keys';
import { parseAndCrossCheck } from '../server/fetch-list';
import { LISTED_SOLANA, SDN_CUT } from './sdn-fixture';

/**
 * Changes OFAC could make to the file's format. The list keeps the union of
 * the parser's keys and the text scan's, so each change either finds all
 * four Solana addresses, or finds them with a warning that the two readings
 * differ. The changes are made to entry 58287's SOL id, as published.
 */

const ADDRESS = '6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbWmr4U';
const ID = [
  '      <id>',
  '        <uid>200100</uid>',
  '        <idType>Digital Currency Address - SOL</idType>',
  `        <idNumber>${ADDRESS}</idNumber>`,
  '      </id>',
].join('\r\n');

function withChangedId(replacement: string): string {
  if (!SDN_CUT.includes(ID)) throw new Error('fixture changed: SOL id of 58287 not found');
  return SDN_CUT.replace(ID, replacement);
}

/** What the refresh would keep from the file, and what it would warn about. */
function reading(xml: string) {
  const result = parseAndCrossCheck(xml);
  if (typeof result === 'string') throw new Error(`refused: ${result}`);
  return { addresses: result.sdn.solanaAddresses, warnings: result.warnings };
}

const HEAD = ADDRESS.slice(0, 20);
const TAIL = ADDRESS.slice(20);
const code = (codePoint: number) => String.fromCodePoint(codePoint);

describe('the real format', () => {
  it('gives exactly its four addresses, with nothing to warn about', () => {
    expect(reading(SDN_CUT)).toEqual({ addresses: LISTED_SOLANA, warnings: [] });
    expect(documentSolanaKeys(SDN_CUT)).toEqual(LISTED_SOLANA);
  });
});

describe('a format change both readings still see', () => {
  it.each([
    ['an attribute on <id>', ID.replace('<id>', '<id uid="200100">')],
    ['an attribute on <idNumber>', ID.replace('<idNumber>', '<idNumber kind="base58">')],
    ['attributes in single quotes', ID.replace('<idNumber>', "<idNumber kind='a>b'>")],
    ['spaces before ">"', ID.replace('</id>', '</id >').replace('</idNumber>', '</idNumber\r\n>')],
    ['CDATA around the value', ID.replace(ADDRESS, `<![CDATA[${ADDRESS}]]>`)],
    ['an entity for the first character', ID.replace(ADDRESS, `&#x36;${ADDRESS.slice(1)}`)],
    [
      'a label in another case',
      ID.replace('Digital Currency Address - SOL', 'DIGITAL CURRENCY ADDRESS - sol'),
    ],
    [
      'the number before the label',
      ID.replace(/(<idType>.*<\/idType>)(\r\n\s*)(<idNumber>.*<\/idNumber>)/, '$3$2$1'),
    ],
  ])('with %s', (_label, changed) => {
    expect(reading(withChangedId(changed))).toEqual({ addresses: LISTED_SOLANA, warnings: [] });
  });

  it('with a namespace prefix on every element', () => {
    const prefixed = SDN_CUT.replace(/<(\/?)([A-Za-z_])/g, '<$1sdn:$2');
    expect(prefixed).toContain('<sdn:idNumber>');
    expect(reading(prefixed)).toEqual({ addresses: LISTED_SOLANA, warnings: [] });
  });

  it.each([
    ['a zero-width space', code(0x200b)],
    ['a soft hyphen', code(0xad)],
    ['a word joiner', code(0x2060)],
    ['a byte order mark', code(0xfeff)],
    ['a zero-width space as a reference', '&#x200B;'],
    ['a soft hyphen as a reference', '&#173;'],
    ['a word joiner as a reference', '&#8288;'],
  ])('with %s inside the value', (_label, invisible) => {
    const hidden = ID.replace(ADDRESS, `${HEAD}${invisible}${TAIL}`);
    expect(reading(withChangedId(hidden))).toEqual({ addresses: LISTED_SOLANA, warnings: [] });
  });
});

describe('a format change only one reading sees keeps the address, and warns', () => {
  it.each([
    ['a line break inside the value', ID.replace(ADDRESS, `${HEAD}\r\n          ${TAIL}`)],
    ['a no-break space inside the value', ID.replace(ADDRESS, `${HEAD}${code(0xa0)}${TAIL}`)],
    [
      'the value split over two <idNumber>',
      ID.replace(`${ADDRESS}</idNumber>`, `${HEAD}</idNumber><idNumber>${TAIL}</idNumber>`),
    ],
    ['the value split by a child element', ID.replace(ADDRESS, `${HEAD}<part/>${TAIL}`)],
    ['a renamed label', ID.replace('Digital Currency Address - SOL', 'Virtual Asset Wallet - SOL')],
    [
      'a renamed <id> element',
      ID.replace('<id>', '<identifier>').replace('</id>', '</identifier>'),
    ],
  ])('with %s', (_label, changed) => {
    expect(reading(withChangedId(changed))).toEqual({
      addresses: LISTED_SOLANA,
      warnings: ['keys_differ'],
    });
  });

  it('with an undefined entity before the value, which the parser can not read', () => {
    expect(reading(withChangedId(ID.replace(ADDRESS, `&sol;${ADDRESS}`)))).toEqual({
      addresses: LISTED_SOLANA,
      warnings: ['keys_differ', 'unreadable_solana_ids'],
    });
  });
});

describe('a value neither reading can use', () => {
  it.each([
    ['cut short', ID.replace(ADDRESS, ADDRESS.slice(0, 40))],
    ['empty', ID.replace(ADDRESS, '')],
    ['an Ethereum address', ID.replace(ADDRESS, '0xe05f529f5284d75624eba386cb716928c3b54a2a')],
    ['a self-closing <idNumber/>', ID.replace(`<idNumber>${ADDRESS}</idNumber>`, '<idNumber/>')],
  ])('labelled SOL and %s, is reported as unreadable', (_label, changed) => {
    const { addresses, warnings } = reading(withChangedId(changed));
    expect(warnings).toEqual(['unreadable_solana_ids']);
    // refresh.ts keeps the last good list's addresses in that case (refresh.test.ts).
    expect(addresses).toHaveLength(3);
  });
});

describe('another chain’s address that looks like a Solana key', () => {
  /** Stellar-style: split at its "I", the 43 characters after it decode to 32 bytes. */
  const STELLAR_STYLE = 'GGALNW444N44IAUELAGLNEW6ECGUA62LEC2JECWCEYJUAEUJUJJGN66Y';
  const LOOK_ALIKE = STELLAR_STYLE.slice(13);

  it('is kept as an extra key, with a warning', () => {
    expect(isSolanaAddress(LOOK_ALIKE)).toBe(true);
    const xlm = ID.replace('- SOL', '- XLM').replace(ADDRESS, STELLAR_STYLE);
    const xml = withChangedId(`${ID}\r\n${xlm}`);
    expect(reading(xml)).toEqual({
      addresses: [...LISTED_SOLANA, LOOK_ALIKE].sort(),
      warnings: ['keys_differ'],
    });
  });

  it('is not cut out of a longer run, such as a Monero address', () => {
    const monero =
      '4AdUndXHHZ6cfufTMvppY6JwXNouMBzSkbLYfpAV5Usx3skxNgYeYTRj5UzqtReoS44qo9mtmXCqY45DJ852K5Jv2684Rge';
    expect(documentSolanaKeys(`<idNumber>${monero}</idNumber>`)).toEqual([]);
  });
});
