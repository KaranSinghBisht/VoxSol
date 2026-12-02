import { describe, expect, it } from 'vitest';
import {
  ContactName,
  containsAddressLike,
  containsHiddenCharacter,
  containsLongDigitRun,
  Intent,
} from '../src/index';

const ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const SYSTEM_PROGRAM = '11111111111111111111111111111111';

/** Splits the address into four-character groups joined by `separator`. */
const split = (separator: string): string => (ADDRESS.match(/.{1,4}/g) ?? []).join(separator);

/** Maps ASCII letters and digits to their fullwidth forms, which NFKC folds back. */
const fullwidth = (text: string): string =>
  text.replace(/[0-9A-Za-z]/g, (char) => String.fromCharCode(char.charCodeAt(0) + 0xfee0));

const accepts = (name: string) => ContactName.safeParse(name).success;

describe('ContactName: valid names', () => {
  it.each(['Mom', 'Rahul bhai', 'माँ', 'Papa ji', 'Flat 101 Ravi', 'Batch 2019 Rohan', 'Neha.S'])(
    'accepts %s',
    (name) => {
      expect(accepts(name)).toBe(true);
    },
  );

  it('normalizes with NFKC and trims', () => {
    expect(ContactName.parse(` ${fullwidth('Mom')} `)).toBe('Mom');
  });
});

// Each case below breaks exactly one rule, so a failure points at that rule.
describe('ContactName: addresses', () => {
  it.each([
    ['a 44 character address', ADDRESS],
    ['a 32 character base58 run', ADDRESS.slice(0, 32)],
    ['an address inside a name', `Mom ${ADDRESS}`],
    ['a run longer than an address', `${ADDRESS}abcdefghij`],
    ['an address split by spaces', split(' ')],
    ['an address split by dashes', split('-')],
    ['an address split by en dashes', split('–')],
    ['a fullwidth address, folded by NFKC', fullwidth(ADDRESS)],
  ])('rejects %s', (_label, name) => {
    expect(accepts(name)).toBe(false);
  });
});

describe('ContactName: hidden characters', () => {
  it.each([
    ['a newline inside the name', 'Mo\nm'],
    ['a zero-width space', 'Ra​hul'],
    ['a zero-width joiner', 'Ra‍hul'],
    ['a soft hyphen', 'Ra­hul'],
    ['a right-to-left override', '‮mom'],
    ['a bidi isolate', 'mom⁦'],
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

  it('rejects an address as the contact of a send intent', () => {
    const input = {
      type: 'send',
      contact: ADDRESS,
      token: 'USDC',
      amount: { value: 10, unit: 'token' },
    };
    expect(Intent.safeParse(input).success).toBe(false);
  });
});

describe('detectors', () => {
  it('spots base58 runs of 32 characters or more', () => {
    expect(containsAddressLike(ADDRESS)).toBe(true);
    expect(containsAddressLike(SYSTEM_PROGRAM)).toBe(true);
    expect(containsAddressLike(SYSTEM_PROGRAM.slice(1))).toBe(false);
  });

  it('ignores characters outside the base58 alphabet', () => {
    // 0, O, I and l are not base58, so they break a run.
    expect(containsAddressLike('0OIl'.repeat(10))).toBe(false);
  });

  it.each([
    ['spaces', ' '],
    ['newlines', '\n'],
    ['dashes', '-'],
    ['soft hyphens', '­'],
    ['zero-width spaces', '​'],
    ['zero-width joiners', '‍'],
  ])('finds an address split by %s only when told to ignore separators', (_label, separator) => {
    expect(containsAddressLike(split(separator))).toBe(false);
    expect(containsAddressLike(split(separator), { ignoreSeparators: true })).toBe(true);
  });

  it('flags control and format characters', () => {
    expect(containsHiddenCharacter('Ra​hul')).toBe(true);
    expect(containsHiddenCharacter('Rahul bhai')).toBe(false);
  });

  it('spots six or more digits, with or without separators', () => {
    expect(containsLongDigitRun('123456')).toBe(true);
    expect(containsLongDigitRun('12 34 56')).toBe(true);
    expect(containsLongDigitRun('12345')).toBe(false);
    expect(containsLongDigitRun('Flat 101 Tower 22')).toBe(false);
  });
});
