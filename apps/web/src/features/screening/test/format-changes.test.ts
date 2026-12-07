import { describe, expect, it } from 'vitest';
import { documentSolanaKeys } from '../server/document-keys';
import { parseAndCrossCheck } from '../server/fetch-list';
import { LISTED_SOLANA, SDN_CUT } from './sdn-fixture';

/**
 * Changes OFAC could make to the file's format. For each, the list is either
 * read with all four Solana addresses, or refused: never accepted with one
 * missing. The changes are made to entry 58287's SOL id, as published.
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

/** What the refresh would do with the file: the addresses it keeps, or why it refuses. */
function verdict(xml: string): readonly string[] | string {
  const result = parseAndCrossCheck(xml);
  return typeof result === 'string' ? result : result.solanaAddresses;
}

const splitAt = 20;
const HEAD = ADDRESS.slice(0, splitAt);
const TAIL = ADDRESS.slice(splitAt);

describe('a format change still finds every address', () => {
  it.each([
    ['an attribute on <id>', ID.replace('<id>', '<id uid="200100">')],
    ['an attribute on <idNumber>', ID.replace('<idNumber>', '<idNumber kind="base58">')],
    ['attributes in single quotes', ID.replace('<idNumber>', "<idNumber kind='a>b'>")],
    [
      'spaces before a closing ">"',
      ID.replace('</id>', '</id >').replace('</idNumber>', '</idNumber\r\n>'),
    ],
    ['CDATA around the value', ID.replace(ADDRESS, `<![CDATA[${ADDRESS}]]>`)],
    ['an entity for the first character', ID.replace(ADDRESS, `&#x36;${ADDRESS.slice(1)}`)],
    [
      'a decimal entity in the middle',
      ID.replace(ADDRESS, `${HEAD}&#${String(TAIL.charCodeAt(0))};${TAIL.slice(1)}`),
    ],
    [
      'a label in another case',
      ID.replace('Digital Currency Address - SOL', 'DIGITAL CURRENCY ADDRESS - sol'),
    ],
    [
      'the number before the label',
      ID.replace(/(<idType>.*<\/idType>)(\r\n\s*)(<idNumber>.*<\/idNumber>)/, '$3$2$1'),
    ],
  ])('with %s', (_label, changed) => {
    expect(verdict(withChangedId(changed))).toEqual(LISTED_SOLANA);
  });

  it('with a namespace prefix on every element', () => {
    const prefixed = SDN_CUT.replace(/<(\/?)([A-Za-z_])/g, '<$1sdn:$2');
    expect(prefixed).toContain('<sdn:idNumber>');
    expect(verdict(prefixed)).toEqual(LISTED_SOLANA);
  });
});

describe('a format change that hides an address is refused', () => {
  it.each([
    ['a line break inside the value', ID.replace(ADDRESS, `${HEAD}\r\n          ${TAIL}`)],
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
    expect(verdict(withChangedId(changed))).toBe('cross_check_mismatch');
  });

  it.each([
    ['cut short', ID.replace(ADDRESS, ADDRESS.slice(0, 40))],
    ['behind an entity XML does not define', ID.replace(ADDRESS, `&sol;${ADDRESS}`)],
    ['empty', ID.replace(ADDRESS, '')],
    ['an Ethereum address', ID.replace(ADDRESS, '0xe05f529f5284d75624eba386cb716928c3b54a2a')],
    ['a self-closing <idNumber/>', ID.replace(`<idNumber>${ADDRESS}</idNumber>`, '<idNumber/>')],
  ])('with a SOL value %s, as unreadable', (_label, changed) => {
    expect(verdict(withChangedId(changed))).toBe('unreadable_solana_ids');
  });
});

describe('documentSolanaKeys', () => {
  it('finds the same four keys in the text as the parser does', () => {
    expect(documentSolanaKeys(SDN_CUT)).toEqual(LISTED_SOLANA);
  });

  it('does not cut a key out of a longer run, such as a Monero address', () => {
    const monero =
      '4AdUndXHHZ6cfufTMvppY6JwXNouMBzSkbLYfpAV5Usx3skxNgYeYTRj5UzqtReoS44qo9mtmXCqY45DJ852K5Jv2684Rge';
    expect(documentSolanaKeys(`<idNumber>${monero}</idNumber>`)).toEqual([]);
  });
});
