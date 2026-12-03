import { describe, expect, it } from 'vitest';
import {
  AddressLikeOutputError,
  assertNoAddressLike,
  containsAddressLike,
  describeBalanceDiff,
  shortAddress,
  type BalanceDiff,
  type Ticker,
} from '../src/index';
import { FEE, MUMMY, MUMMY_ADDRESS, PAPA_ADDRESS, inr, out, sendSol } from './fixtures';

const SHORT_MUMMY = '7xKX…gAsU';

describe('address guard', () => {
  it('throws on an address-like string', () => {
    expect(() => assertNoAddressLike(`Send to ${MUMMY_ADDRESS}`)).toThrow(AddressLikeOutputError);
  });

  it('throws on runs longer than an address, such as a signature', () => {
    expect(containsAddressLike(MUMMY_ADDRESS.repeat(2))).toBe(true);
  });

  it('passes ordinary preview text through unchanged', () => {
    const text = 'You send 0.5 SOL (about ₹3,450). नेटवर्क फ़ीस 0.000005 SOL (लगभग ₹0.03) लगेगी।';
    expect(assertNoAddressLike(text)).toBe(text);
  });

  it('ignores base58 runs shorter than 32 characters', () => {
    expect(containsAddressLike(MUMMY_ADDRESS.slice(0, 31))).toBe(false);
  });

  it('refuses an address smuggled in as a ticker', () => {
    const diff: BalanceDiff = {
      movements: [{ ...out('SOL', 1n, inr(1), MUMMY), symbol: MUMMY_ADDRESS as Ticker }],
      networkFee: FEE,
    };
    for (const mode of ['text', 'speech'] as const) {
      expect(() => describeBalanceDiff(diff, 'en', mode)).toThrow();
    }
  });
});

describe('address guard: short addresses', () => {
  it('shortens an address to its first and last 4 characters', () => {
    expect(shortAddress(MUMMY_ADDRESS)).toBe(SHORT_MUMMY);
  });

  it('allows exactly the short addresses it is given', () => {
    const text = `to Mummy (${SHORT_MUMMY}).`;
    expect(assertNoAddressLike(text, { shortAddresses: [SHORT_MUMMY] })).toBe(text);
  });

  it.each([
    ['no allowed short address, as in speech', `to Mummy (${SHORT_MUMMY}).`, []],
    ['a different recipient', `to Papa (${shortAddress(PAPA_ADDRESS)}).`, [SHORT_MUMMY]],
    ['a longer abbreviation', 'to Mummy (7xKXt…gAsU).', [SHORT_MUMMY]],
    ['a short address glued to more base58', `to Mummy (a${SHORT_MUMMY}).`, [SHORT_MUMMY]],
    ['three dots instead of an ellipsis', 'to Mummy (7xKX...gAsU).', [SHORT_MUMMY]],
    ['a fullwidth short address', 'to Mummy (７ｘＫＸ…ｇＡｓＵ).', [SHORT_MUMMY]],
    [
      'a full address beside an allowed short one',
      `${SHORT_MUMMY} ${MUMMY_ADDRESS}`,
      [SHORT_MUMMY],
    ],
  ])('rejects %s', (_label, text, shortAddresses) => {
    expect(() => assertNoAddressLike(text, { shortAddresses })).toThrow(AddressLikeOutputError);
  });

  it('refuses to allow anything but the short form', () => {
    expect(() => assertNoAddressLike('text', { shortAddresses: [MUMMY_ADDRESS] })).toThrow(
      RangeError,
    );
  });

  it('lets text name the recipient and keeps speech free of any address', () => {
    expect(describeBalanceDiff(sendSol(MUMMY), 'en', 'text')).toContain(`Mummy (${SHORT_MUMMY})`);
    expect(describeBalanceDiff(sendSol(MUMMY), 'en', 'speech')).not.toContain('7xKX');
  });

  it('accepts decimals and sentence ends, which are not abbreviations', () => {
    const text = 'Network fee: 0.000005 SOL (about ₹0.03). You receive at least 1.5 USDC.';
    expect(assertNoAddressLike(text)).toBe(text);
  });
});
