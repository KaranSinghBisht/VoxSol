import { describe, expect, it } from 'vitest';
import {
  AddressLikeOutputError,
  assertNoAddressLike,
  containsAddressLike,
  describeBalanceDiff,
  shortAddress,
  type BalanceDiff,
} from '../src/index';
import {
  FEE,
  LETTERS_ONLY_ADDRESS,
  MUMMY,
  MUMMY_ADDRESS,
  PAPA_ADDRESS,
  inr,
  out,
  sendSol,
} from './fixtures';

const SHORT_MUMMY = '7xKX…gAsU';

/** 32 base58 letters in a row: the strict scan alone takes it for an address. */
const LONG_NAME = 'AnantharamanVenkataramanKrishnan';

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

  it('refuses an address smuggled in as a mint', () => {
    const diff: BalanceDiff = {
      movements: [{ ...out('SOL', 1n, inr(1), MUMMY), mint: MUMMY_ADDRESS }],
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

describe('address guard: recipient names', () => {
  it('lets a long name through only when it is an allowed name', () => {
    const text = `to ${LONG_NAME} (${SHORT_MUMMY}).`;
    const shortAddresses = [SHORT_MUMMY];
    expect(containsAddressLike(LONG_NAME)).toBe(true);
    expect(() => assertNoAddressLike(text, { shortAddresses })).toThrow(AddressLikeOutputError);
    expect(assertNoAddressLike(text, { shortAddresses, names: [LONG_NAME] })).toBe(text);
  });

  it.each([
    ['a full address', MUMMY_ADDRESS],
    ['a full address without digits', LETTERS_ONLY_ADDRESS],
    ['an address spaced in fours', MUMMY_ADDRESS.replace(/(.{4})(?=.)/g, '$1 ')],
    ['an abbreviated address', '7xKX...gAsU'],
    ['a phone number', 'Ravi 9876543210'],
    ['a name with outer spaces', ' Mummy '],
    ['an empty name', ''],
  ])('refuses to allow %s as a name', (_label, name) => {
    expect(() => assertNoAddressLike('text', { names: [name] })).toThrow(RangeError);
  });

  it('still refuses a full address beside an allowed name, with or without digits', () => {
    for (const address of [MUMMY_ADDRESS, LETTERS_ONLY_ADDRESS]) {
      const text = `to ${LONG_NAME} (${address}).`;
      expect(() => assertNoAddressLike(text, { names: [LONG_NAME] })).toThrow(
        AddressLikeOutputError,
      );
    }
  });

  it('skips a name only where it stands on its own, never inside a longer run', () => {
    const glued = `to ${LONG_NAME}abc.`;
    expect(() => assertNoAddressLike(glued, { names: [LONG_NAME] })).toThrow(
      AddressLikeOutputError,
    );
    const inside = `to ${'A'.repeat(20)}Ravi${'B'.repeat(20)}.`;
    expect(() => assertNoAddressLike(inside, { names: ['Ravi'] })).toThrow(AddressLikeOutputError);
  });

  it('never lets an allowed name hide an abbreviated address elsewhere in the text', () => {
    // Each name is valid alone, and blanking it out must not split "7xKX..gAsU" apart.
    for (const names of [['gAsU'], ['7xKX'], ['7xKX', 'gAsU']]) {
      expect(() => assertNoAddressLike('pay 7xKX..gAsU now', { names })).toThrow(
        AddressLikeOutputError,
      );
    }
  });

  it('skips the longest name first, so a shorter one never splits it', () => {
    const longer = `Ravi ${LONG_NAME}`;
    const text = `to Ravi (${SHORT_MUMMY}) and to ${longer} (${shortAddress(PAPA_ADDRESS)}).`;
    const shortAddresses = [SHORT_MUMMY, shortAddress(PAPA_ADDRESS)];
    expect(assertNoAddressLike(text, { shortAddresses, names: ['Ravi', longer] })).toBe(text);
  });
});
