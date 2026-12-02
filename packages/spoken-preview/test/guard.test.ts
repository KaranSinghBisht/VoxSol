import { describe, expect, it } from 'vitest';
import {
  AddressLikeOutputError,
  assertNoAddressLike,
  containsAddressLike,
  describeBalanceDiff,
  type BalanceDiff,
  type Ticker,
} from '../src/index';

const ADDRESS = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';

describe('address guard', () => {
  it('throws on an address-like string', () => {
    expect(() => assertNoAddressLike(`Send to ${ADDRESS}`)).toThrow(AddressLikeOutputError);
  });

  it('throws on runs longer than an address, such as a signature', () => {
    expect(containsAddressLike(ADDRESS.repeat(2))).toBe(true);
  });

  it('passes ordinary preview text through unchanged', () => {
    const text = 'You send 0.5 SOL (about ₹3,450). नेटवर्क फ़ीस लगभग ₹1 लगेगी।';
    expect(assertNoAddressLike(text)).toBe(text);
  });

  it('ignores base58 runs shorter than 32 characters', () => {
    expect(containsAddressLike(ADDRESS.slice(0, 31))).toBe(false);
  });

  it('refuses an address smuggled in as a ticker', () => {
    const diff: BalanceDiff = {
      leaving: [{ symbol: ADDRESS as Ticker, amount: 1, inr: 1 }],
      arriving: [],
      networkFeeInr: 1,
    };
    for (const mode of ['text', 'speech'] as const) {
      expect(() => describeBalanceDiff(diff, 'en', mode)).toThrow();
    }
  });
});
