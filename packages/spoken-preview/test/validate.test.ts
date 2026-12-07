import { describe, expect, it } from 'vitest';
import {
  AddressLikeOutputError,
  describeBalanceDiff,
  type BalanceDiff,
  type Language,
  type PreviewMode,
} from '../src/index';
import {
  FEE,
  JUPITER,
  MUMMY,
  MUMMY_ADDRESS,
  SWAP,
  UNKNOWN_MINT,
  arriving,
  inr,
  mintOf,
  out,
} from './fixtures';

/** Builds a diff from loose parts, the way an untyped caller might. */
const diffOf = (parts: unknown): BalanceDiff => parts as BalanceDiff;

const sendWith = (movement: Record<string, unknown>): BalanceDiff =>
  diffOf({ movements: [{ ...out('SOL', 1n, inr(1), MUMMY), ...movement }], networkFee: FEE });

const contactNamed = (name: string): BalanceDiff => sendWith({ counterparty: { ...MUMMY, name } });

const feeOf = (networkFee: unknown): BalanceDiff => diffOf({ movements: [], networkFee });

const routingFee = (mint: string, baseUnits: bigint) => ({ mint, baseUnits, value: null });

const preview = (diff: BalanceDiff) => () => describeBalanceDiff(diff, 'en', 'text');

/** Splits the address into four-character groups joined by `separator`. */
const split = (separator: string): string => (MUMMY_ADDRESS.match(/.{1,4}/g) ?? []).join(separator);

/** The USDC mint with its last character changed: a valid address, but not the registry's. */
const ALMOST_USDC = `${mintOf('USDC').slice(0, -1)}w`;

describe('validation: missing fields and wrong types', () => {
  it.each<[string, BalanceDiff, RegExp]>([
    ['a diff that is not an object', diffOf([]), /diff must be an object/],
    ['missing movements', diffOf({ networkFee: FEE }), /diff\.movements is missing/],
    ['movements that are not an array', diffOf({ movements: 'SOL', networkFee: FEE }), /array/],
    ['a movement that is not an object', diffOf({ movements: [null], networkFee: FEE }), /object/],
    ['a number of base units', sendWith({ baseUnits: 1 }), /baseUnits must be a bigint/],
    ['missing base units', sendWith({ baseUnits: undefined }), /baseUnits is missing/],
    ['a missing mint', sendWith({ mint: undefined }), /mint is missing/],
    ['a mint that is not a string', sendWith({ mint: 42 }), /mint must be a string/],
    ['decimals from the caller', sendWith({ decimals: 9 }), /not a symbol or decimals/],
    ['a symbol from the caller', sendWith({ symbol: 'USDC' }), /not a symbol or decimals/],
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
    ['a mint the registry does not know', sendWith({ mint: UNKNOWN_MINT }), /not a token in/],
    ['a mint one character off', sendWith({ mint: ALMOST_USDC }), /not a token in/],
    ['a lowercased mint', sendWith({ mint: mintOf('USDC').toLowerCase() }), /not a token in/],
    ['an empty mint', sendWith({ mint: '' }), /not a token in/],
    ['zero base units', sendWith({ baseUnits: 0n }), /more than zero/],
    ['negative base units', sendWith({ baseUnits: -1n }), /more than zero/],
    ['more than a u64 holds', sendWith({ baseUnits: 2n ** 64n }), /u64 maximum/],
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
      diffOf({ ...SWAP, routingFee: routingFee(mintOf('USDC'), 0n) }),
      /more than zero/,
    ],
    [
      'a routing fee in an unknown token',
      diffOf({ ...SWAP, routingFee: routingFee(UNKNOWN_MINT, 1n) }),
      /routingFee\.mint is not a token in the registry/,
    ],
    [
      'a routing fee with nothing moving',
      diffOf({ movements: [], networkFee: FEE, routingFee: routingFee(mintOf('USDC'), 1n) }),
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

  it('never echoes a name, an address or a mint in an error', () => {
    const badName = sendWith({ counterparty: { ...MUMMY, name: 'Quux​' } });
    const badAddress = sendWith({ counterparty: { ...MUMMY, address: 'Xyzzy-not-an-address' } });
    const badMint = sendWith({ mint: 'XyzzyMint' });
    for (const diff of [badName, badAddress, badMint]) {
      expect(preview(diff)).toThrow(/^(?![\s\S]*(Quux|Xyzzy))/);
    }
  });
});

describe('validation: names read out to the user', () => {
  it.each([
    ['an empty name', '', /1 to 64 characters/],
    ['a name with outer spaces', ' Mummy ', /without outer spaces/],
    ['a name NFKC would change', 'Ｍｕｍｍｙ', /NFKC-normalized/],
    ['a name over 64 characters', 'M'.repeat(65), /1 to 64 characters/],
    ['a zero-width space', 'Mu​mmy', /invisible characters/],
    ['a right-to-left override', '‮Mummy', /invisible characters/],
    ['an address split by dots', split('.'), /must not hold an address/],
    ['an address split by combining marks', split('\u0489'), /must not hold an address/],
    ['an address split by grapheme joiners', split('\u034F'), /invisible characters/],
    ['a phone number', 'Mummy 98765 43210', /phone or account number/],
  ])('rejects %s with a RangeError', (_label, name, message) => {
    expect(preview(contactNamed(name))).toThrow(RangeError);
    expect(preview(contactNamed(name))).toThrow(message);
  });

  it.each([
    ['a short address', `Mummy ${MUMMY_ADDRESS.slice(0, 4)}…${MUMMY_ADDRESS.slice(-4)}`],
    ['an abbreviated address with dots', `Mummy ${MUMMY_ADDRESS.slice(0, 4)}...gAsU`],
    ['a full address', MUMMY_ADDRESS],
    // Address poisoning: a contact saved under the start of the address its
    // victim expects to pay would otherwise read "to 7xKXtg2C… (9WzD…AWWM)".
    ['the first 32 characters of an address', MUMMY_ADDRESS.slice(0, 32)],
    ['42 of the 44 characters of an address', MUMMY_ADDRESS.slice(0, 42)],
    ['an address with Cyrillic lookalikes', '7хКХtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'],
  ])('refuses %s in a name as an address, before any output', (_label, name) => {
    expect(preview(contactNamed(name))).toThrow(RangeError);
    expect(preview(contactNamed(name))).toThrow(/must not hold an address/);
    expect(preview(contactNamed(name))).not.toThrow(AddressLikeOutputError);
  });

  it('checks a swap venue with the same rule', () => {
    const diff = diffOf({ ...SWAP, movements: [out('SOL', 1n, null, { ...JUPITER, venue: '' })] });
    expect(preview(diff)).toThrow(/venue must be 1 to 64 characters/);
  });

  it('holds a venue to the strict output rule too, since only names are exempt', () => {
    const venue = 'AnantharamanVenkataramanKrishnan';
    const diff = diffOf({ ...SWAP, movements: [out('SOL', 1n, null, { ...JUPITER, venue })] });
    expect(preview(diff)).toThrow(RangeError);
    expect(preview(diff)).toThrow(/venue must not hold an address/);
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
      routingFee: { mint: mintOf('USDC'), baseUnits: 1n, value: null },
    };
    for (const lang of ['en', 'hi'] as const) {
      for (const mode of ['text', 'speech'] as const) {
        expect(() => describeBalanceDiff(diff, lang, mode)).not.toThrow();
      }
    }
  });
});
