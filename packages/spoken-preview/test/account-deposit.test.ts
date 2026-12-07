import { describe, expect, it } from 'vitest';
import {
  describeBalanceDiff,
  type BalanceDiff,
  type Language,
  type PreviewMode,
} from '../src/index';
import { FEE, MUMMY, SWAP, inr, mintOf, out } from './fixtures';

/**
 * 1.5 USDC to a contact who has no USDC account yet: the send opens one for
 * them, and the 0.00148844 SOL it holds (mainnet rent for a token account,
 * December 2026) stays in their account. It is not a network fee, and it is
 * not refunded to the sender.
 */
const SEND_OPENING_ACCOUNT: BalanceDiff = {
  movements: [out('USDC', 1_500_000n, inr(130), MUMMY)],
  networkFee: FEE,
  accountDeposit: {
    lamports: 1_488_440n,
    value: inr(0.11),
    holder: 'recipient',
    mint: mintOf('USDC'),
  },
};

/** A swap into USDC that opens the user's own USDC account. */
const SWAP_OPENING_ACCOUNT: BalanceDiff = {
  ...SWAP,
  accountDeposit: { lamports: 1_488_440n, value: inr(0.11), holder: 'you', mint: mintOf('USDC') },
};

describe('describeBalanceDiff: a send that opens the contact’s token account', () => {
  it.each<[Language, PreviewMode, string]>([
    [
      'en',
      'text',
      "You send 1.5 USDC (about ₹130) to Mummy (7xKX…gAsU). Network fee: 0.000005 SOL (about ₹0.03). Opening Mummy's USDC account costs 0.00148844 SOL (about ₹0.11), which stays in Mummy's account.",
    ],
    [
      'hi',
      'text',
      'आप Mummy (7xKX…gAsU) को 1.5 USDC (लगभग ₹130) भेजेंगे। नेटवर्क फ़ीस 0.000005 SOL (लगभग ₹0.03) लगेगी। Mummy का USDC खाता खोलने में 0.00148844 SOL (लगभग ₹0.11) लगेंगे, जो Mummy के खाते में ही रहेंगे।',
    ],
    [
      'en',
      'speech',
      "You send one point five U S D C, about one hundred thirty rupees, to Mummy. Network fee, zero point zero zero zero zero zero five Sol, about three paise. Opening Mummy's U S D C account costs at most zero point zero zero one four eight nine Sol, about eleven paise, which stays in Mummy's account.",
    ],
    [
      'hi',
      'speech',
      'आप Mummy को एक दशमलव पांच यू एस डी सी, यानी लगभग एक सौ तीस रुपये, भेजेंगे। नेटवर्क फ़ीस शून्य दशमलव शून्य शून्य शून्य शून्य शून्य पांच सोल, यानी लगभग तीन पैसे, लगेगी। Mummy का यू एस डी सी खाता खोलने में ज़्यादा से ज़्यादा शून्य दशमलव शून्य शून्य एक चार आठ नौ सोल, यानी लगभग ग्यारह पैसे, लगेंगे, जो Mummy के खाते में ही रहेंगे।',
    ],
  ])('in %s, %s mode', (lang, mode, expected) => {
    expect(describeBalanceDiff(SEND_OPENING_ACCOUNT, lang, mode)).toBe(expected);
  });

  it('says “price unavailable” for a deposit without a valuation', () => {
    const diff = {
      ...SEND_OPENING_ACCOUNT,
      accountDeposit: {
        lamports: 1_488_440n,
        value: null,
        holder: 'recipient' as const,
        mint: mintOf('USDC'),
      },
    };
    expect(describeBalanceDiff(diff, 'en', 'text')).toContain(
      "Opening Mummy's USDC account costs 0.00148844 SOL (price unavailable), which stays in Mummy's account.",
    );
  });

  it('keeps the deposit out of the network fee and the amount sent', () => {
    const text = describeBalanceDiff(SEND_OPENING_ACCOUNT, 'en', 'text');
    expect(text).toContain('Network fee: 0.000005 SOL');
    expect(text).toContain('You send 1.5 USDC');
  });
});

describe('describeBalanceDiff: a swap that opens the user’s own token account', () => {
  it.each<[Language, PreviewMode, RegExp]>([
    [
      'en',
      'text',
      /Opening your USDC account costs 0\.00148844 SOL \(about ₹0\.11\), which stays in that account\.$/,
    ],
    [
      'hi',
      'text',
      /आपका USDC खाता खोलने में 0\.00148844 SOL \(लगभग ₹0\.11\) लगेंगे, जो आपके उसी खाते में रहेंगे।$/,
    ],
    [
      'en',
      'speech',
      /Opening your U S D C account costs at most zero point zero zero one four eight nine Sol, about eleven paise, which stays in that account\.$/,
    ],
    [
      'hi',
      'speech',
      /आपका यू एस डी सी खाता खोलने में ज़्यादा से ज़्यादा शून्य दशमलव शून्य शून्य एक चार आठ नौ सोल, यानी लगभग ग्यारह पैसे, लगेंगे, जो आपके उसी खाते में रहेंगे।$/,
    ],
  ])('in %s, %s mode', (lang, mode, expected) => {
    expect(describeBalanceDiff(SWAP_OPENING_ACCOUNT, lang, mode)).toMatch(expected);
  });
});

describe('validation of accountDeposit', () => {
  const deposit = { lamports: 1n, value: null, holder: 'recipient', mint: mintOf('USDC') };
  const withDeposit = (accountDeposit: unknown, movements = SEND_OPENING_ACCOUNT.movements) =>
    ({ movements, networkFee: FEE, accountDeposit }) as unknown as BalanceDiff;
  const preview = (diff: BalanceDiff) => () => describeBalanceDiff(diff, 'en', 'text');

  it.each<[string, BalanceDiff, RegExp]>([
    ['zero lamports', withDeposit({ ...deposit, lamports: 0n }), /more than zero/],
    ['negative lamports', withDeposit({ ...deposit, lamports: -1n }), /more than zero/],
    ['above the u64 maximum', withDeposit({ ...deposit, lamports: 2n ** 64n }), /u64 maximum/],
    ['nothing moving', withDeposit(deposit, []), /needs tokens that move/],
    ['an unknown holder', withDeposit({ ...deposit, holder: 'bank' }), /holder must be/],
    [
      'a mint outside the registry',
      withDeposit({ ...deposit, mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' }),
      /not a token in the registry/,
    ],
    [
      'a recipient’s account with no contact receiving',
      withDeposit(deposit, SWAP.movements),
      /needs tokens going to a contact/,
    ],
  ])('throws a RangeError on %s', (_label, diff, message) => {
    expect(preview(diff)).toThrow(RangeError);
    expect(preview(diff)).toThrow(message);
  });

  it.each<[string, BalanceDiff, RegExp]>([
    ['lamports as a number', withDeposit({ ...deposit, lamports: 1 }), /must be a bigint/],
    [
      'a missing valuation field',
      withDeposit({ lamports: 1n, holder: 'you', mint: mintOf('USDC') }),
      /accountDeposit\.value is missing/,
    ],
    [
      'a missing mint',
      withDeposit({ lamports: 1n, value: null, holder: 'you' }),
      /accountDeposit\.mint is missing/,
    ],
    ['a deposit that is not an object', withDeposit(5n), /accountDeposit must be an object/],
  ])('throws a TypeError on %s', (_label, diff, message) => {
    expect(preview(diff)).toThrow(TypeError);
    expect(preview(diff)).toThrow(message);
  });
});
