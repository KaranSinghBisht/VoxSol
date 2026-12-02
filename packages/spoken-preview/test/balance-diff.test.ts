import { describe, expect, it } from 'vitest';
import {
  describeBalanceDiff,
  type BalanceDiff,
  type Language,
  type PreviewMode,
  type Ticker,
} from '../src/index';

const SWAP: BalanceDiff = {
  leaving: [{ symbol: 'SOL', amount: 0.5, inr: 3450 }],
  arriving: [{ symbol: 'USDC', amount: 41.2, inr: 3812.2 }],
  networkFeeInr: 1.2,
};

const SEND: BalanceDiff = {
  leaving: [{ symbol: 'USDC', amount: 2.16, inr: 200 }],
  arriving: [],
  networkFeeInr: 0.04,
};

describe('describeBalanceDiff: a swap', () => {
  it.each<[Language, PreviewMode, string]>([
    [
      'en',
      'text',
      'You send 0.5 SOL (about ₹3,450) and receive at least 41.2 USDC (about ₹3,812). Network fee about ₹1.',
    ],
    [
      'hi',
      'text',
      'आप 0.5 SOL (लगभग ₹3,450) भेजेंगे और कम से कम 41.2 USDC (लगभग ₹3,812) पाएंगे। नेटवर्क फ़ीस लगभग ₹1 लगेगी।',
    ],
    [
      'en',
      'speech',
      'You send zero point five Sol, about three thousand four hundred fifty rupees, and receive at least forty one point two U S D C, about three thousand eight hundred twelve rupees. Network fee about one rupee.',
    ],
    [
      'hi',
      'speech',
      'आप शून्य दशमलव पांच सोल, यानी लगभग तीन हज़ार चार सौ पचास रुपये, भेजेंगे और कम से कम इकतालीस दशमलव दो यू एस डी सी, यानी लगभग तीन हज़ार आठ सौ बारह रुपये, पाएंगे। नेटवर्क फ़ीस लगभग एक रुपया लगेगी।',
    ],
  ])('in %s, %s mode', (lang, mode, expected) => {
    expect(describeBalanceDiff(SWAP, lang, mode)).toBe(expected);
  });
});

describe('describeBalanceDiff: other shapes', () => {
  it('describes a send, with a fee under a rupee in paise', () => {
    expect(describeBalanceDiff(SEND, 'en', 'text')).toBe(
      'You send 2.16 USDC (about ₹200). Network fee about ₹0.04.',
    );
    expect(describeBalanceDiff(SEND, 'hi', 'speech')).toBe(
      'आप दो दशमलव एक छह यू एस डी सी, यानी लगभग दो सौ रुपये, भेजेंगे। नेटवर्क फ़ीस लगभग चार पैसे लगेगी।',
    );
  });

  it('describes tokens arriving with nothing leaving', () => {
    const diff: BalanceDiff = { leaving: [], arriving: SWAP.arriving, networkFeeInr: 1.2 };
    expect(describeBalanceDiff(diff, 'en', 'text')).toBe(
      'You receive at least 41.2 USDC (about ₹3,812). Network fee about ₹1.',
    );
  });

  it('says when nothing moves and there is no fee', () => {
    const diff: BalanceDiff = { leaving: [], arriving: [], networkFeeInr: 0 };
    expect(describeBalanceDiff(diff, 'en', 'text')).toBe(
      'Nothing leaves or arrives in your wallet. No network fee.',
    );
    expect(describeBalanceDiff(diff, 'hi', 'text')).toBe(
      'आपके वॉलेट में न कुछ आएगा, न कुछ जाएगा। कोई नेटवर्क फ़ीस नहीं लगेगी।',
    );
  });

  it('lists several tokens', () => {
    const diff: BalanceDiff = {
      leaving: [...SWAP.leaving, { symbol: 'USDT', amount: 10, inr: 925.5 }],
      arriving: [],
      networkFeeInr: 0.004,
    };
    expect(describeBalanceDiff(diff, 'en', 'text')).toBe(
      'You send 0.5 SOL (about ₹3,450) and 10 USDT (about ₹926). Network fee less than ₹0.01.',
    );
    expect(describeBalanceDiff(diff, 'hi', 'text')).toBe(
      'आप 0.5 SOL (लगभग ₹3,450) और 10 USDT (लगभग ₹926) भेजेंगे। नेटवर्क फ़ीस ₹0.01 से कम लगेगी।',
    );
  });

  it.each<[Language]>([['en'], ['hi']])('keeps %s speech free of digits and symbols', (lang) => {
    const spoken = describeBalanceDiff(SWAP, lang, 'speech');
    expect(spoken).not.toMatch(/[\p{Nd}₹$]/u);
  });

  it('shows big amounts in lakh and crore', () => {
    const diff: BalanceDiff = {
      leaving: [{ symbol: 'USDC', amount: 150000, inr: 13875000 }],
      arriving: [],
      networkFeeInr: 1,
    };
    expect(describeBalanceDiff(diff, 'en', 'text')).toBe(
      'You send 1,50,000 USDC (about ₹1,38,75,000). Network fee about ₹1.',
    );
    expect(describeBalanceDiff(diff, 'en', 'speech')).toBe(
      'You send one lakh fifty thousand U S D C, about one crore thirty eight lakh seventy five thousand rupees. Network fee about one rupee.',
    );
  });
});

describe('describeBalanceDiff: rounding direction', () => {
  const diff: BalanceDiff = {
    leaving: [{ symbol: 'SOL', amount: 0.12341, inr: 851.5 }],
    arriving: [{ symbol: 'USDC', amount: 41.2366, inr: 3812.2 }],
    networkFeeInr: 1.2,
  };

  it('rounds what you send up and what you receive down, on screen', () => {
    expect(describeBalanceDiff(diff, 'en', 'text')).toBe(
      'You send 0.1235 SOL (about ₹852) and receive at least 41.23 USDC (about ₹3,812). Network fee about ₹1.',
    );
  });

  it('rounds the same way in speech', () => {
    expect(describeBalanceDiff(diff, 'hi', 'speech')).toBe(
      'आप शून्य दशमलव एक दो तीन पांच सोल, यानी लगभग आठ सौ बावन रुपये, भेजेंगे और कम से कम इकतालीस दशमलव दो तीन यू एस डी सी, यानी लगभग तीन हज़ार आठ सौ बारह रुपये, पाएंगे। नेटवर्क फ़ीस लगभग एक रुपया लगेगी।',
    );
  });
});

describe('describeBalanceDiff: unknown prices', () => {
  const diff: BalanceDiff = {
    leaving: SWAP.leaving,
    arriving: [{ symbol: 'USDC', amount: 41.2, inr: null }],
    networkFeeInr: 1.2,
  };

  it.each<[Language, PreviewMode, string]>([
    [
      'en',
      'text',
      'You send 0.5 SOL (about ₹3,450) and receive at least 41.2 USDC (price unavailable). Network fee about ₹1.',
    ],
    [
      'hi',
      'text',
      'आप 0.5 SOL (लगभग ₹3,450) भेजेंगे और कम से कम 41.2 USDC (कीमत उपलब्ध नहीं) पाएंगे। नेटवर्क फ़ीस लगभग ₹1 लगेगी।',
    ],
    [
      'en',
      'speech',
      'You send zero point five Sol, about three thousand four hundred fifty rupees, and receive at least forty one point two U S D C, price unavailable. Network fee about one rupee.',
    ],
    [
      'hi',
      'speech',
      'आप शून्य दशमलव पांच सोल, यानी लगभग तीन हज़ार चार सौ पचास रुपये, भेजेंगे और कम से कम इकतालीस दशमलव दो यू एस डी सी, कीमत उपलब्ध नहीं, पाएंगे। नेटवर्क फ़ीस लगभग एक रुपया लगेगी।',
    ],
  ])('says the price is unavailable in %s, %s mode', (lang, mode, expected) => {
    expect(describeBalanceDiff(diff, lang, mode)).toBe(expected);
  });

  it('never calls a missing price ₹0', () => {
    expect(describeBalanceDiff(diff, 'en', 'text')).not.toContain('₹0');
  });
});

describe('describeBalanceDiff: routing fee', () => {
  const diff: BalanceDiff = {
    ...SWAP,
    routingFee: { symbol: 'USDC', amount: 0.041234, inr: 3.81 },
  };

  it.each<[Language, PreviewMode, string]>([
    ['en', 'text', 'Network fee about ₹1. Routing fee 0.04124 USDC (about ₹4).'],
    ['hi', 'text', 'नेटवर्क फ़ीस लगभग ₹1 लगेगी। रूटिंग फ़ीस 0.04124 USDC (लगभग ₹4) लगेगी।'],
    [
      'en',
      'speech',
      'Network fee about one rupee. Routing fee zero point zero four one two four U S D C, about four rupees.',
    ],
    [
      'hi',
      'speech',
      'नेटवर्क फ़ीस लगभग एक रुपया लगेगी। रूटिंग फ़ीस शून्य दशमलव शून्य चार एक दो चार यू एस डी सी, यानी लगभग चार रुपये, लगेगी।',
    ],
  ])('names it, rounded up, in %s, %s mode', (lang, mode, expectedEnding) => {
    expect(describeBalanceDiff(diff, lang, mode).endsWith(expectedEnding)).toBe(true);
  });

  it('says nothing about routing when there is no routing fee', () => {
    expect(describeBalanceDiff(SWAP, 'en', 'text')).not.toContain('Routing');
  });
});

describe('describeBalanceDiff: invalid input', () => {
  const withLeaving = (symbol: string, amount: number, inr: number | null): BalanceDiff => ({
    leaving: [{ symbol: symbol as Ticker, amount, inr }],
    arriving: [],
    networkFeeInr: 1,
  });

  it.each<[string, BalanceDiff]>([
    ['an unknown ticker', withLeaving('BONK', 1, 1)],
    ['a zero amount', withLeaving('SOL', 0, 1)],
    ['a negative amount', withLeaving('SOL', -1, 1)],
    ['a NaN rupee value', withLeaving('SOL', 1, Number.NaN)],
    ['a negative fee', { ...SWAP, networkFeeInr: -1 }],
    ['a negative rupee value', withLeaving('SOL', 1, -1)],
    ['a missing rupee value', withLeaving('SOL', 1, undefined as unknown as number)],
    ['a zero routing fee', { ...SWAP, routingFee: { symbol: 'USDC', amount: 0, inr: 0 } }],
    [
      'a routing fee in an unknown token',
      { ...SWAP, routingFee: { symbol: 'BONK' as Ticker, amount: 1, inr: null } },
    ],
  ])('rejects %s', (_label, diff) => {
    expect(() => describeBalanceDiff(diff, 'en', 'text')).toThrow(RangeError);
  });

  it('rejects an unsupported language or mode', () => {
    expect(() => describeBalanceDiff(SWAP, 'fr' as Language, 'text')).toThrow(RangeError);
    expect(() => describeBalanceDiff(SWAP, 'en', 'html' as PreviewMode)).toThrow(RangeError);
  });

  it('rejects a list that is not an array', () => {
    const diff = { leaving: 'SOL', arriving: [], networkFeeInr: 1 } as unknown as BalanceDiff;
    expect(() => describeBalanceDiff(diff, 'en', 'text')).toThrow(TypeError);
  });
});
