import { describe, expect, it } from 'vitest';
import {
  AddressLikeOutputError,
  describeBalanceDiff,
  type BalanceDiff,
  type Language,
  type PreviewMode,
} from '../src/index';
import { FEE, JUPITER, MUMMY, MUMMY_ADDRESS, SWAP, arriving, inr, out } from './fixtures';

/** Builds a diff from loose parts, the way an untyped caller might. */
const diffOf = (parts: unknown): BalanceDiff => parts as BalanceDiff;

const sendWith = (movement: Record<string, unknown>): BalanceDiff =>
  diffOf({ movements: [{ ...out('SOL', 1n, inr(1), MUMMY), ...movement }], networkFee: FEE });

const contactNamed = (name: string): BalanceDiff => sendWith({ counterparty: { ...MUMMY, name } });

const feeOf = (networkFee: unknown): BalanceDiff => diffOf({ movements: [], networkFee });

const routingFee = (symbol: string, baseUnits: bigint) => ({
  symbol,
  baseUnits,
  decimals: 6,
  value: null,
});

const preview = (diff: BalanceDiff) => () => describeBalanceDiff(diff, 'en', 'text');

/** Splits the address into four-character groups joined by `separator`. */
const split = (separator: string): string => (MUMMY_ADDRESS.match(/.{1,4}/g) ?? []).join(separator);

describe('validation: missing fields and wrong types', () => {
  it.each<[string, BalanceDiff, RegExp]>([
    ['a diff that is not an object', diffOf([]), /diff must be an object/],
    ['missing movements', diffOf({ networkFee: FEE }), /diff\.movements is missing/],
    ['movements that are not an array', diffOf({ movements: 'SOL', networkFee: FEE }), /array/],
    ['a movement that is not an object', diffOf({ movements: [null], networkFee: FEE }), /object/],
    ['a number of base units', sendWith({ baseUnits: 1 }), /baseUnits must be a bigint/],
    ['missing base units', sendWith({ baseUnits: undefined }), /baseUnits is missing/],
    ['missing decimals', sendWith({ decimals: undefined }), /decimals is missing/],
    ['a symbol that is not a string', sendWith({ symbol: 42 }), /symbol must be a string/],
    ['a missing valuation', sendWith({ value: undefined }), /value is missing/],
    [
      'a valuation that is not a number',
      sendWith({ value: { amount: '1', currency: 'INR' } }),
      /amount must be a number/,
    ],
    [
      'an outgoing movement with no counterparty',
      sendWith({ counterparty: undefined }),
      /counterparty is missing/,
    ],
    ['a name that is not a string', contactNamed(7 as unknown as string), /name must be a string/],
    ['a missing network fee', diffOf({ movements: [] }), /networkFee is missing/],
    ['lamports as a number', feeOf({ lamports: 5000, value: null }), /lamports must be a bigint/],
    ['a fee with no valuation field', feeOf({ lamports: 5000n }), /networkFee\.value is missing/],
  ])('throws a TypeError on %s', (_label, diff, message) => {
    expect(preview(diff)).toThrow(TypeError);
    expect(preview(diff)).toThrow(message);
  });
});

describe('validation: values out of range', () => {
  it.each<[string, BalanceDiff, RegExp]>([
    ['an unknown ticker', sendWith({ symbol: 'BONK' }), /Unknown ticker/],
    ['zero base units', sendWith({ baseUnits: 0n }), /more than zero/],
    ['negative base units', sendWith({ baseUnits: -1n }), /more than zero/],
    ['more than a u64 holds', sendWith({ baseUnits: 2n ** 64n }), /u64 maximum/],
    ['fractional decimals', sendWith({ decimals: 1.5 }), /decimals must be a whole number/],
    ['negative decimals', sendWith({ decimals: -1 }), /decimals must be a whole number/],
    ['decimals above 255', sendWith({ decimals: 256 }), /decimals must be a whole number/],
    ['an unknown direction', sendWith({ direction: 'sideways' }), /direction must be/],
    ['a negative valuation', sendWith({ value: inr(-1) }), /zero or more/],
    ['a NaN valuation', sendWith({ value: inr(Number.NaN) }), /zero or more/],
    ['an unknown currency', sendWith({ value: { amount: 1, currency: 'USD' } }), /currency/],
    ['an unknown kind', sendWith({ counterparty: { kind: 'bridge' } }), /kind must be/],
    [
      'an invalid contact address',
      sendWith({ counterparty: { ...MUMMY, address: 'not an address' } }),
      /address must be a Solana address/,
    ],
    [
      'a truncated contact address',
      sendWith({ counterparty: { ...MUMMY, address: MUMMY_ADDRESS.slice(0, 32) } }),
      /address must be a Solana address/,
    ],
    [
      'a counterparty on tokens coming in',
      diffOf({
        movements: [{ ...arriving('SOL', 1n, null), counterparty: MUMMY }],
        networkFee: FEE,
      }),
      /only for tokens going out/,
    ],
    ['a negative fee', feeOf({ lamports: -1n, value: null }), /lamports must be zero or more/],
    ['a fee above the u64 maximum', feeOf({ lamports: 2n ** 64n, value: null }), /u64 maximum/],
    [
      'a zero routing fee',
      diffOf({ ...SWAP, routingFee: routingFee('USDC', 0n) }),
      /more than zero/,
    ],
    [
      'a routing fee in an unknown token',
      diffOf({ ...SWAP, routingFee: routingFee('BONK', 1n) }),
      /Unknown ticker/,
    ],
    [
      'a routing fee with nothing moving',
      diffOf({ movements: [], networkFee: FEE, routingFee: routingFee('USDC', 1n) }),
      /routingFee needs a swap/,
    ],
  ])('throws a RangeError on %s', (_label, diff, message) => {
    expect(preview(diff)).toThrow(RangeError);
    expect(preview(diff)).toThrow(message);
  });

  it('rejects an unsupported language or mode', () => {
    expect(() => describeBalanceDiff(SWAP, 'fr' as Language, 'text')).toThrow(RangeError);
    expect(() => describeBalanceDiff(SWAP, 'en', 'html' as PreviewMode)).toThrow(RangeError);
  });

  it('never echoes a name or an address in an error', () => {
    const badName = sendWith({ counterparty: { ...MUMMY, name: 'Quux\u200B' } });
    const badAddress = sendWith({ counterparty: { ...MUMMY, address: 'Xyzzy-not-an-address' } });
    for (const diff of [badName, badAddress]) {
      expect(preview(diff)).toThrow(/^(?![\s\S]*(Quux|Xyzzy))/);
    }
  });
});

describe('validation: names read out to the user', () => {
  it.each([
    ['an empty name', '', /1 to 64 characters/],
    ['a name with outer spaces', ' Mummy ', /without outer spaces/],
    ['a name over 64 characters', 'M'.repeat(65), /1 to 64 characters/],
    ['a zero-width space', 'Mu\u200Bmmy', /invisible characters/],
    ['a right-to-left override', '\u202EMummy', /invisible characters/],
    ['an address split by dots', split('.'), /must not hold an address/],
    ['an address split by combining marks', split('\u034F'), /must not hold an address/],
  ])('rejects %s with a RangeError', (_label, name, message) => {
    expect(preview(contactNamed(name))).toThrow(RangeError);
    expect(preview(contactNamed(name))).toThrow(message);
  });

  it.each([
    ['a short address', `Mummy ${MUMMY_ADDRESS.slice(0, 4)}…${MUMMY_ADDRESS.slice(-4)}`],
    ['a long base58 run', MUMMY_ADDRESS.slice(0, 32)],
  ])('refuses %s in a name as address-like, before any output', (_label, name) => {
    expect(preview(contactNamed(name))).toThrow(RangeError);
    expect(preview(contactNamed(name))).toThrow(/must not hold an address/);
    expect(preview(contactNamed(name))).not.toThrow(AddressLikeOutputError);
  });

  it('checks a swap venue the same way', () => {
    const diff = diffOf({ ...SWAP, movements: [out('SOL', 1n, null, { ...JUPITER, venue: '' })] });
    expect(preview(diff)).toThrow(/venue must be 1 to 64 characters/);
  });

  it('accepts a Devanagari contact name', () => {
    expect(describeBalanceDiff(contactNamed('मम्मी'), 'hi', 'text')).toContain(
      'मम्मी (7xKX…gAsU) को',
    );
  });
});

describe('validation: null valuations are fine', () => {
  it('never throws on a null valuation, anywhere', () => {
    const diff: BalanceDiff = {
      movements: [out('SOL', 1n, null, MUMMY), arriving('USDC', 1n, null)],
      networkFee: { lamports: 5000n, value: null },
      routingFee: { symbol: 'USDC', baseUnits: 1n, decimals: 6, value: null },
    };
    for (const lang of ['en', 'hi'] as const) {
      for (const mode of ['text', 'speech'] as const) {
        expect(() => describeBalanceDiff(diff, lang, mode)).not.toThrow();
      }
    }
  });
});
