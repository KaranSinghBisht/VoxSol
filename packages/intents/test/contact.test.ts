import { describe, expect, it } from 'vitest';
import { ContactName, containsHiddenCharacter, containsLongDigitRun, Intent } from '../src/index';

const ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const OTHER_ADDRESS = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

/** Splits the address into four-character groups joined by `separator`. */
const split = (address: string, separator: string): string =>
  (address.match(/.{1,4}/g) ?? []).join(separator);

/** Maps ASCII letters and digits to their fullwidth forms, which NFKC folds back. */
const fullwidth = (text: string): string =>
  text.replace(/[0-9A-Za-z]/g, (char) => String.fromCharCode(char.charCodeAt(0) + 0xfee0));

const accepts = (name: string) => ContactName.safeParse(name).success;

describe('ContactName: valid names', () => {
  it.each([
    'Mom',
    'Rahul bhai',
    'माँ',
    'Papa ji',
    'Flat 101 Ravi',
    'Batch 2019 Rohan',
    'Neha.S',
    'Mom ❤️',
    // 34 base58 letters once the spaces go: too short to decode to 32 bytes.
    'Papa ji Ravi Kumar Sharma Pune Chacha Tau',
  ])('accepts %s', (name) => {
    expect(accepts(name)).toBe(true);
  });

  it.each(['मम्मी', 'पापा जी', 'राहुल भैया', 'चाचा जी पुणे वाले', 'दीदी २'])(
    'accepts the Devanagari name %s',
    (name) => {
      expect(accepts(name)).toBe(true);
    },
  );

  it('normalizes with NFKC and trims', () => {
    expect(ContactName.parse(` ${fullwidth('Mom')} `)).toBe('Mom');
  });

  it('refuses a piece of an address, which a reader would take for the address itself', () => {
    expect(accepts(ADDRESS.slice(0, 32))).toBe(false);
    expect(accepts(ADDRESS.slice(0, 42))).toBe(false);
  });
});

// Each case below breaks exactly one rule, so a failure points at that rule.
describe('ContactName: addresses', () => {
  it.each([
    ['a 44 character address', ADDRESS],
    ['a 43 character address', TOKEN_PROGRAM],
    ['an address inside a name', `Mom ${ADDRESS}`],
    ['an address glued to a name', `Mom${ADDRESS}`],
    ['a run longer than an address', `${ADDRESS}abcdefghij`],
    ['a fullwidth address, folded by NFKC', fullwidth(ADDRESS)],
  ])('rejects %s', (_label, name) => {
    expect(accepts(name)).toBe(false);
  });

  it.each([
    ['spaces', ' '],
    ['dashes', '-'],
    ['en dashes', '–'],
    ['dots', '.'],
    ['underscores', '_'],
    ['slashes', '/'],
    ['commas', ','],
    ['colons', ':'],
    ['combining grapheme joiners (U+034F)', '\u034F'],
    ['variation selectors (U+FE0F)', '\uFE0F'],
  ])('rejects a real address split by %s', (_label, separator) => {
    for (const address of [ADDRESS, OTHER_ADDRESS, TOKEN_PROGRAM]) {
      expect(accepts(split(address, separator))).toBe(false);
    }
  });

  it('rejects an address split by mixed separators inside a name', () => {
    const disguised = `Mom ${ADDRESS.slice(0, 11)}_${ADDRESS.slice(11, 22)}/${ADDRESS.slice(22)}`;
    expect(accepts(disguised)).toBe(false);
  });
});

describe('ContactName: hidden characters', () => {
  it.each([
    ['a newline inside the name', 'Mo\nm'],
    ['a zero-width space', 'Ra\u200Bhul'],
    ['a zero-width joiner', 'Ra\u200Dhul'],
    ['a soft hyphen', 'Ra\u00ADhul'],
    ['a right-to-left override', '\u202Emom'],
    ['a bidi isolate', 'mom\u2066'],
  ])('rejects %s', (_label, name) => {
    expect(accepts(name)).toBe(false);
  });
});

describe('ContactName: numbers and length', () => {
  it.each([
    ['a phone number', '9876543210'],
    ['a phone number with a country code', '+91 98765 43210'],
    ['a dashed account number', '1234-5678-9012'],
    ['an en-dashed phone number', '98765–43210'],
    ['Devanagari digits', '९८७६५४३२१०'],
    ['a name with a long number', 'Ravi 123456'],
    ['digits split by an underscore', '98765_43210'],
    ['digits split by a slash', '98765/43210'],
    ['digits split by a comma', '98765,43210'],
  ])('rejects %s', (_label, name) => {
    expect(accepts(name)).toBe(false);
  });

  it.each([
    ['an empty string', ''],
    ['only spaces', '   '],
    // "l" is not base58, so this breaks only the length rule.
    ['a name over 64 characters', 'l'.repeat(65)],
  ])('rejects %s', (_label, name) => {
    expect(accepts(name)).toBe(false);
  });

  it('stops at the length check for an overlong name', () => {
    const result = ContactName.safeParse(`${ADDRESS} `.repeat(500));
    expect(result.error?.issues).toHaveLength(1);
  });

  it('rejects an address as the contact of a send intent', () => {
    const input = {
      type: 'send',
      contact: ADDRESS,
      token: 'USDC',
      amount: { value: '10', unit: 'token' },
    };
    expect(Intent.safeParse(input).success).toBe(false);
  });
});

describe('detectors', () => {
  it('flags control and format characters', () => {
    expect(containsHiddenCharacter('Ra\u200Bhul')).toBe(true);
    expect(containsHiddenCharacter('Rahul bhai')).toBe(false);
  });

  it('spots six or more digits, with or without separators', () => {
    expect(containsLongDigitRun('123456')).toBe(true);
    expect(containsLongDigitRun('12 34 56')).toBe(true);
    expect(containsLongDigitRun('98765_43210')).toBe(true);
    expect(containsLongDigitRun('98765/43210')).toBe(true);
    expect(containsLongDigitRun('98765,43210')).toBe(true);
    expect(containsLongDigitRun('98765\u200B43210')).toBe(true);
    expect(containsLongDigitRun('1_2_3_4_5_6')).toBe(true);
    expect(containsLongDigitRun('12345')).toBe(false);
    expect(containsLongDigitRun('1_2_3_4_5')).toBe(false);
    expect(containsLongDigitRun('Flat 101 Tower 22')).toBe(false);
    expect(containsLongDigitRun('Flat 12')).toBe(false);
    expect(containsLongDigitRun('Ravi 2')).toBe(false);
  });
});
