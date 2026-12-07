import { describe, expect, it } from 'vitest';
import {
  describeBalanceDiff,
  type BalanceDiff,
  type Language,
  type PreviewMode,
} from '../src/index';
import { FEE, MUMMY, SWAP, inr, out } from './fixtures';

/**
 * 1.5 USDC to a contact who has no USDC account yet: the send opens one, and
 * the 0.00148844 SOL it holds (mainnet rent for a token account, December
 * 2026) is not a network fee.
 */
const SEND_OPENING_ACCOUNT: BalanceDiff = {
  movements: [out('USDC', 1_500_000n, inr(130), MUMMY)],
  networkFee: FEE,
  accountDeposit: { lamports: 1_488_440n, value: inr(0.11) },
};

describe('describeBalanceDiff: a send that opens the recipient’s token account', () => {
  it.each<[Language, PreviewMode, string]>([
    [
      'en',
      'text',
      'You send 1.5 USDC (about ₹130) to Mummy (7xKX…gAsU). Network fee: 0.000005 SOL (about ₹0.03). Deposit to open a token account: 0.00148844 SOL (about ₹0.11).',
    ],
    [
      'hi',
      'text',
      'आप Mummy (7xKX…gAsU) को 1.5 USDC (लगभग ₹130) भेजेंगे। नेटवर्क फ़ीस 0.000005 SOL (लगभग ₹0.03) लगेगी। टोकन खाता खोलने के लिए जमा राशि 0.00148844 SOL (लगभग ₹0.11) लगेगी।',
    ],
    [
      'en',
      'speech',
      'You send one point five U S D C, about one hundred thirty rupees, to Mummy. Network fee, zero point zero zero zero zero zero five Sol, about three paise. Deposit to open a token account, at most zero point zero zero one four eight nine Sol, about eleven paise.',
    ],
    [
      'hi',
      'speech',
      'आप Mummy को एक दशमलव पांच यू एस डी सी, यानी लगभग एक सौ तीस रुपये, भेजेंगे। नेटवर्क फ़ीस शून्य दशमलव शून्य शून्य शून्य शून्य शून्य पांच सोल, यानी लगभग तीन पैसे, लगेगी। टोकन खाता खोलने के लिए जमा राशि ज़्यादा से ज़्यादा शून्य दशमलव शून्य शून्य एक चार आठ नौ सोल, यानी लगभग ग्यारह पैसे, लगेगी।',
    ],
  ])('in %s, %s mode', (lang, mode, expected) => {
    expect(describeBalanceDiff(SEND_OPENING_ACCOUNT, lang, mode)).toBe(expected);
  });

  it('says “price unavailable” for a deposit without a valuation', () => {
    const diff = { ...SEND_OPENING_ACCOUNT, accountDeposit: { lamports: 1_488_440n, value: null } };
    expect(describeBalanceDiff(diff, 'en', 'text')).toContain(
      'Deposit to open a token account: 0.00148844 SOL (price unavailable).',
    );
  });

  it('keeps the deposit out of the network fee and the amount sent', () => {
    const text = describeBalanceDiff(SEND_OPENING_ACCOUNT, 'en', 'text');
    expect(text).toContain('Network fee: 0.000005 SOL');
    expect(text).toContain('You send 1.5 USDC');
  });

  it('can describe a swap that opens the user’s own account for what arrives', () => {
    const diff = { ...SWAP, accountDeposit: { lamports: 1_488_440n, value: null } };
    expect(describeBalanceDiff(diff, 'en', 'text')).toMatch(
      /Network fee: [^.]+\.\d+ SOL \([^)]*\)\. Deposit to open a token account: 0\.00148844 SOL \(price unavailable\)\.$/,
    );
  });
});

describe('validation of accountDeposit', () => {
  const withDeposit = (accountDeposit: unknown, movements = SEND_OPENING_ACCOUNT.movements) =>
    ({ movements, networkFee: FEE, accountDeposit }) as unknown as BalanceDiff;
  const preview = (diff: BalanceDiff) => () => describeBalanceDiff(diff, 'en', 'text');

  it.each<[string, BalanceDiff, RegExp]>([
    ['zero lamports', withDeposit({ lamports: 0n, value: null }), /more than zero/],
    ['negative lamports', withDeposit({ lamports: -1n, value: null }), /more than zero/],
    ['above the u64 maximum', withDeposit({ lamports: 2n ** 64n, value: null }), /u64 maximum/],
    ['nothing moving', withDeposit({ lamports: 1n, value: null }, []), /needs tokens that move/],
  ])('throws a RangeError on %s', (_label, diff, message) => {
    expect(preview(diff)).toThrow(RangeError);
    expect(preview(diff)).toThrow(message);
  });

  it.each<[string, BalanceDiff, RegExp]>([
    ['lamports as a number', withDeposit({ lamports: 1, value: null }), /must be a bigint/],
    [
      'a missing valuation field',
      withDeposit({ lamports: 1n }),
      /accountDeposit\.value is missing/,
    ],
    ['a deposit that is not an object', withDeposit(5n), /accountDeposit must be an object/],
  ])('throws a TypeError on %s', (_label, diff, message) => {
    expect(preview(diff)).toThrow(TypeError);
    expect(preview(diff)).toThrow(message);
  });
});
