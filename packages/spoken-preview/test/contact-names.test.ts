import { ContactName, contactNameProblem } from '@voxsol/intents';
import { describe, expect, it } from 'vitest';
import {
  AddressLikeOutputError,
  assertNoAddressLike,
  describeBalanceDiff,
  shortAddress,
  type BalanceDiff,
  type Language,
  type PreviewMode,
} from '../src/index';
import { FEE, LETTERS_ONLY_ADDRESS, MUMMY_ADDRESS, PAPA_ADDRESS, inr, out } from './fixtures';

const BOTH: readonly [Language, PreviewMode][] = [
  ['en', 'text'],
  ['hi', 'text'],
  ['en', 'speech'],
  ['hi', 'speech'],
];

const sendTo = (name: string): BalanceDiff => ({
  movements: [out('USDC', 2_000_000n, inr(177), { kind: 'contact', name, address: PAPA_ADDRESS })],
  networkFee: FEE,
});

/** Splits text into four-character groups joined by `separator`. */
const split = (text: string, separator: string): string =>
  (text.match(/.{1,4}/g) ?? []).join(separator);

/** Long names people really save, each passing ContactName. */
const LONG_NAMES = [
  // The audit's case: 32 base58 letters in a row, which do not decode to an address.
  'AnantharamanVenkataramanKrishnan',
  'SrinivasaraghavanVenkatasubramanian',
  'Papa ji Ravi Kumar Sharma Pune Chacha Tau',
  'Venkata Subrahmanya Sastry Bhamidipati Garu',
  'राहुल भैया दिल्ली वाले',
];

/** Raw inputs ContactName refuses, one rule each. */
const REFUSED = [
  MUMMY_ADDRESS,
  LETTERS_ONLY_ADDRESS,
  split(MUMMY_ADDRESS, ' '),
  split(LETTERS_ONLY_ADDRESS, '.'),
  `Mom${MUMMY_ADDRESS}`,
  '7xKX...gAsU',
  '7xKX ... gAsU',
  '7xKX⋯gAsU',
  `Mummy ${shortAddress(MUMMY_ADDRESS)}`,
  // A piece of an address: it does not decode to one, but a reader would take it for one.
  MUMMY_ADDRESS.slice(0, 32),
  MUMMY_ADDRESS.slice(0, 42),
  // The same address with Cyrillic lookalikes, and with letters base58 leaves out.
  '7хКХtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
  '7xKXtg2CW87d97TXJS0pbD5jBkheTqA8lTZRuJosgAsU',
  '9876543210',
  'Ravi +91 98765 43210',
  'Mo\nm',
  'Ra​hul',
  '‮mom',
  'l'.repeat(65),
  '',
  '   ',
];

/** Raw inputs ContactName accepts, some of which it normalizes. */
const ACCEPTED = [
  ...LONG_NAMES,
  'Mummy',
  ' Rahul bhai ',
  'Ｍｏｍ',
  'Neha.S',
  'Ravi...',
  'Mom ❤️',
  'Flat 101 Ravi',
  'दीदी २',
];

describe('contact names: long real names reach the confirmation', () => {
  it.each(LONG_NAMES)('passes ContactName and the preview with %s', (name) => {
    expect(ContactName.parse(name)).toBe(name);
    for (const [lang, mode] of BOTH) {
      const preview = describeBalanceDiff(sendTo(name), lang, mode);
      expect(preview).toContain(mode === 'text' ? `${name} (9WzD…AWWM)` : name);
    }
  });
});

describe('contact names: one rule for intents and the preview', () => {
  it.each(REFUSED)('refuses %j in intents, in validation and in the guard', (raw) => {
    expect(ContactName.safeParse(raw).success).toBe(false);
    expect(contactNameProblem(raw)).not.toBeNull();
    for (const [lang, mode] of BOTH) {
      const preview = () => describeBalanceDiff(sendTo(raw), lang, mode);
      expect(preview).toThrow(RangeError);
      expect(preview).not.toThrow(AddressLikeOutputError);
    }
    expect(() => assertNoAddressLike('text', { names: [raw] })).toThrow(RangeError);
  });

  it.each(ACCEPTED)('accepts %j as ContactName gives it, in validation and in the guard', (raw) => {
    const name = ContactName.parse(raw);
    expect(contactNameProblem(name)).toBeNull();
    for (const [lang, mode] of BOTH) {
      expect(() => describeBalanceDiff(sendTo(name), lang, mode)).not.toThrow();
    }
    expect(assertNoAddressLike(`to ${name}.`, { names: [name] })).toBe(`to ${name}.`);
  });

  it('refuses a name ContactName would still have to normalize', () => {
    for (const raw of [' Rahul bhai ', 'Ｍｏｍ']) {
      expect(contactNameProblem(raw)).toBe('not_normalized');
      expect(() => describeBalanceDiff(sendTo(raw), 'en', 'text')).toThrow(/NFKC-normalized/);
    }
  });
});

describe('contact names: a full address is refused everywhere', () => {
  it.each([
    ['with digits', MUMMY_ADDRESS],
    ['without digits', LETTERS_ONLY_ADDRESS],
  ])('refuses a full address %s', (_label, address) => {
    expect(ContactName.safeParse(address).success).toBe(false);
    expect(contactNameProblem(address)).toBe('address');
    for (const [lang, mode] of BOTH) {
      expect(() => describeBalanceDiff(sendTo(address), lang, mode)).toThrow(
        /must not hold an address/,
      );
    }
    expect(() => assertNoAddressLike(`to ${address}.`)).toThrow(AddressLikeOutputError);
    expect(() => assertNoAddressLike('text', { names: [address] })).toThrow(RangeError);
    expect(() => assertNoAddressLike(`to Ravi (${address}).`, { names: ['Ravi'] })).toThrow(
      AddressLikeOutputError,
    );
  });
});
