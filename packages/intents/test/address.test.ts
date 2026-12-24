import { describe, expect, it } from 'vitest';
import {
  containsAbbreviatedAddress,
  containsAddressFragment,
  containsAddressLike,
  containsHiddenAddress,
  decodeBase58,
  isSolanaAddress,
} from '../src/index';

const ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const SYSTEM_PROGRAM = '11111111111111111111111111111111';

/** Splits the address into four-character groups joined by `separator`. */
const split = (address: string, separator: string): string =>
  (address.match(/.{1,4}/g) ?? []).join(separator);

describe('decodeBase58', () => {
  it('decodes a known value', () => {
    const helloWorld = Uint8Array.from(Array.from('hello world', (char) => char.charCodeAt(0)));
    expect(decodeBase58('StV1DL6CwTryKyV')).toEqual(helloWorld);
  });

  it('reads each leading "1" as a zero byte', () => {
    expect(decodeBase58('1')).toEqual(Uint8Array.from([0]));
    expect(decodeBase58('112')).toEqual(Uint8Array.from([0, 0, 1]));
    expect(decodeBase58('5Q')).toEqual(Uint8Array.from([255]));
    expect(decodeBase58('')).toEqual(new Uint8Array(0));
  });

  it('decodes addresses to 32 bytes', () => {
    for (const address of [ADDRESS, TOKEN_PROGRAM, SYSTEM_PROGRAM]) {
      expect(decodeBase58(address)).toHaveLength(32);
    }
  });

  it.each(['0', 'O', 'I', 'l', 'a b', 'é'])('returns null for %j, outside the alphabet', (text) => {
    expect(decodeBase58(text)).toBeNull();
  });
});

describe('isSolanaAddress', () => {
  it('accepts real addresses, 32 to 44 characters long', () => {
    expect([ADDRESS, TOKEN_PROGRAM, SYSTEM_PROGRAM].every(isSolanaAddress)).toBe(true);
  });

  it.each([
    ['a 32-character prefix, which decodes to 24 bytes', ADDRESS.slice(0, 32)],
    ['one character too many', `${ADDRESS}1`],
    ['31 ones', '1'.repeat(31)],
    ['a character outside the alphabet', `${ADDRESS.slice(0, 43)}0`],
    ['an empty string', ''],
  ])('rejects %s', (_label, text) => {
    expect(isSolanaAddress(text)).toBe(false);
  });
});

describe('containsAddressLike: strict, for output', () => {
  it('spots base58 runs of 32 characters or more', () => {
    expect(containsAddressLike(ADDRESS)).toBe(true);
    expect(containsAddressLike(ADDRESS.slice(0, 32))).toBe(true);
    expect(containsAddressLike(SYSTEM_PROGRAM.slice(1))).toBe(false);
  });

  it('ignores characters outside the base58 alphabet', () => {
    expect(containsAddressLike('0OIl'.repeat(10))).toBe(false);
  });

  it('does not join words across separators', () => {
    expect(containsAddressLike(split(ADDRESS, ' '))).toBe(false);
  });
});

describe('containsAbbreviatedAddress', () => {
  it.each([
    '7xKX…gAsU',
    '7xKX...gAsU',
    '7xKX..gAsU',
    'Mummy 7xKX…gAsU',
    'Mom..Dad',
    '７ｘＫＸ…ｇＡｓＵ',
    // Spaces around the dots, and marks that stand in for them.
    '7xKX ... gAsU',
    '7xKX . . gAsU',
    '7xKX···gAsU',
    '7xKX•••gAsU',
    '7xKX⋯gAsU',
    '7xKX ⋮ gAsU',
    'Ravi ... Kumar',
  ])('spots %s', (text) => {
    expect(containsAbbreviatedAddress(text)).toBe(true);
  });

  it.each([
    'Neha.S',
    'Prof. Sharma',
    'Smt. Devi · Pune',
    'Ravi...',
    '...Ravi',
    '0.000005 SOL',
    'about ₹0.03. You',
  ])('passes %s, which has no ellipsis between base58', (text) => {
    expect(containsAbbreviatedAddress(text)).toBe(false);
  });
});

describe('containsAddressFragment: a piece of an address a reader would recognize', () => {
  it.each([
    ['the first 32 characters', ADDRESS.slice(0, 32)],
    ['42 of the 44 characters', ADDRESS.slice(0, 42)],
    ['the first 20 characters', ADDRESS.slice(0, 20)],
    ['a fragment spaced in fours', ADDRESS.slice(0, 32).replace(/(.{4})/g, '$1 ')],
    ['a fragment after a name', `Mom ${ADDRESS.slice(0, 24)}`],
    // "0", "O", "I" and "l" are not base58, so they would split a base58 run.
    ['letters base58 leaves out', '7xKXtg2CW87d97TXJS0pbD5jBkheTqA8lTZRuJosgAsU'],
    // Cyrillic х, К and Х in place of the Latin ones.
    ['Cyrillic lookalikes', '7хКХtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'],
    ['Greek lookalikes', '7xΚΧtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'],
  ])('flags %s', (_label, text) => {
    expect(containsAddressFragment(text)).toBe(true);
  });

  it.each([
    'AnantharamanVenkataramanKrishnan',
    'Papa ji Ravi Kumar Sharma Pune Chacha Tau',
    'Flat 101 Ravi',
    'Batch 2019 Rohan',
    'Ravi Kumar work 2',
    'राहुल भैया दिल्ली वाले 2',
    'Mummy मम्मी 2',
    ADDRESS.slice(0, 19),
  ])('passes %s', (name) => {
    expect(containsAddressFragment(name)).toBe(false);
  });

  it('passes a long run without any digit, which a name can be', () => {
    expect(containsAddressFragment('SrinivasaraghavanVenkatasubramanian')).toBe(false);
  });
});

describe('containsHiddenAddress: separators and invisible marks', () => {
  it.each([
    ['spaces', ' '],
    ['newlines', '\n'],
    ['dashes', '-'],
    ['en dashes', '–'],
    ['dots', '.'],
    ['underscores', '_'],
    ['slashes', '/'],
    ['commas', ','],
    ['soft hyphens', '\u00AD'],
    ['zero-width spaces', '\u200B'],
    ['zero-width joiners', '\u200D'],
    ['combining grapheme joiners (U+034F)', '\u034F'],
    ['variation selectors (U+FE0F)', '\uFE0F'],
    ['emoji', '🙂'],
  ])('finds an address split by %s', (_label, separator) => {
    expect(containsHiddenAddress(split(ADDRESS, separator))).toBe(true);
    expect(containsHiddenAddress(split(TOKEN_PROGRAM, separator))).toBe(true);
  });

  it('finds an address glued to other letters', () => {
    expect(containsHiddenAddress(`Mom${ADDRESS}`)).toBe(true);
    expect(containsHiddenAddress(`${ADDRESS}abcdefghij`)).toBe(true);
    expect(containsHiddenAddress(`Mom ${split(ADDRESS, '.')} ji`)).toBe(true);
  });

  it.each([
    ['1 and then zeros', '4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM'],
    ['0, 1 and then zeros', '1tJ93RwaVfE1PEMxd5rpZZuPtLCwbEaDCrNBhAy8Cw'],
    ['nothing but 255', 'JEKNVnkbo3jma5nREBBJCDoXFVeKkD56V3xKrvRmWxFG'],
  ])('finds an address at the edge of what 32 bytes hold: %s', (_label, address) => {
    expect(decodeBase58(address)).toHaveLength(32);
    expect(containsHiddenAddress(address)).toBe(true);
    expect(containsHiddenAddress(`Mom ${split(address, '.')} ji`)).toBe(true);
  });

  it('finds the system program, which is all ones, also glued to other letters', () => {
    expect(containsHiddenAddress(SYSTEM_PROGRAM)).toBe(true);
    expect(containsHiddenAddress(`Mom${SYSTEM_PROGRAM}`)).toBe(true);
    expect(containsHiddenAddress(`Mom${SYSTEM_PROGRAM}ji`)).toBe(true);
  });

  it('finds a fullwidth address, folded by NFKC', () => {
    const fullwidth = ADDRESS.replace(/[0-9A-Za-z]/g, (char) =>
      String.fromCharCode(char.charCodeAt(0) + 0xfee0),
    );
    expect(containsHiddenAddress(fullwidth)).toBe(true);
  });
});

describe('containsHiddenAddress: real names', () => {
  it.each([
    'Papa ji Ravi Kumar Sharma Pune Chacha Tau',
    'Rahul bhai',
    'Flat 101 Ravi',
    'Batch 2019 Rohan',
    'माँ',
    'पापा जी',
    'राहुल भैया दिल्ली वाले',
    'Mom ❤️',
  ])('passes %s', (name) => {
    expect(containsHiddenAddress(name)).toBe(false);
  });

  it('passes a run of 42 letters: too short a number for an address', () => {
    expect(containsHiddenAddress('z'.repeat(42))).toBe(false);
  });

  it('passes base58 that does not decode to 32 bytes', () => {
    expect(containsHiddenAddress(ADDRESS.slice(0, 32))).toBe(false);
    expect(containsHiddenAddress(ADDRESS.slice(0, 42))).toBe(false);
  });

  it('flags a real address that has no digit, written out or spaced in fours', () => {
    // About 1 in 1,700 random addresses has no digit; this one was generated that way.
    const lettersOnly = 'BXGQhCvADukRpFEpiiHrokgdBxpboywetaRmjriAgFAX';
    expect(decodeBase58(lettersOnly)).toHaveLength(32);
    expect(containsHiddenAddress(lettersOnly)).toBe(true);
    expect(containsHiddenAddress(`Mom ${lettersOnly.replace(/(.{4})/g, '$1 ')}`)).toBe(true);
  });
});
