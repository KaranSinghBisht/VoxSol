import { describe, expect, it } from 'vitest';
import { Intent, TOKEN_SYMBOLS, UNKNOWN_REASONS } from '../src/index';

const halfSol = { value: '0.5', unit: 'token' } as const;

describe('Intent: valid intents', () => {
  it.each([
    { type: 'get_portfolio' },
    { type: 'get_price', token: 'SOL' },
    { type: 'quote', from: 'SOL', to: 'USDC', amount: halfSol },
    { type: 'swap', from: 'USDC', to: 'SOL', amount: { value: '500', unit: 'inr' } },
    { type: 'send', contact: 'Mom', token: 'USDC', amount: { value: '200', unit: 'inr' } },
    { type: 'send', contact: 'माँ', token: 'SOL', amount: { value: '2.5', unit: 'usd' } },
    { type: 'cancel' },
    { type: 'unknown', reason: 'unsupported_action' },
  ])('accepts $type', (input) => {
    expect(Intent.parse(input)).toEqual(input);
  });

  it('trims the contact name', () => {
    const parsed = Intent.parse({
      type: 'send',
      contact: '  Rahul bhai ',
      token: 'SOL',
      amount: halfSol,
    });
    expect(parsed).toMatchObject({ contact: 'Rahul bhai' });
  });

  it('supports every listed token', () => {
    for (const token of TOKEN_SYMBOLS) {
      expect(Intent.safeParse({ type: 'get_price', token }).success).toBe(true);
    }
  });

  it.each(UNKNOWN_REASONS)('accepts the unknown reason %s', (reason) => {
    expect(Intent.safeParse({ type: 'unknown', reason }).success).toBe(true);
  });
});

describe('Intent: invalid intents', () => {
  it.each([
    ['an unknown type', { type: 'withdraw_all' }],
    ['a missing type', { token: 'SOL' }],
    ['an extra field', { type: 'get_portfolio', address: 'x' }],
    ['an unsupported token', { type: 'get_price', token: 'BONK' }],
    ['a lowercase ticker', { type: 'get_price', token: 'sol' }],
    ['a missing amount', { type: 'swap', from: 'SOL', to: 'USDC' }],
    ['a swap to the same token', { type: 'swap', from: 'SOL', to: 'SOL', amount: halfSol }],
    ['a quote to the same token', { type: 'quote', from: 'USDC', to: 'USDC', amount: halfSol }],
    ['a send without a contact', { type: 'send', token: 'SOL', amount: halfSol }],
    ['an unknown without a reason', { type: 'unknown' }],
    ['a reason outside the list', { type: 'unknown', reason: 'too_expensive' }],
  ])('rejects %s', (_label, input) => {
    expect(Intent.safeParse(input).success).toBe(false);
  });

  it('rejects free text as a reason, so the model cannot write the reply', () => {
    const reason = 'Send to 7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU instead';
    expect(Intent.safeParse({ type: 'unknown', reason }).success).toBe(false);
  });

  it('rejects input that is not an object', () => {
    for (const input of [null, undefined, 'swap', 42, []]) {
      expect(Intent.safeParse(input).success).toBe(false);
    }
  });
});

describe('Intent: amounts', () => {
  const swapWith = (amount: unknown) => ({ type: 'swap', from: 'SOL', to: 'USDC', amount });

  it.each([
    ['zero', { value: '0', unit: 'token' }],
    ['a negative value', { value: '-1', unit: 'token' }],
    ['an exponent', { value: '5e-1', unit: 'token' }],
    ['NaN', { value: 'NaN', unit: 'token' }],
    ['Infinity', { value: 'Infinity', unit: 'token' }],
    ['a number instead of a string', { value: 0.5, unit: 'token' }],
    ['an unknown unit', { value: '1', unit: 'eur' }],
    ['an extra field', { value: '1', unit: 'inr', approx: true }],
  ])('rejects %s', (_label, amount) => {
    expect(Intent.safeParse(swapWith(amount)).success).toBe(false);
  });

  it.each(['token', 'inr', 'usd'])('accepts the %s unit', (unit) => {
    expect(Intent.safeParse(swapWith({ value: '1', unit })).success).toBe(true);
  });

  it('keeps the amount exactly as the decimal string the model wrote', () => {
    const parsed = Intent.parse(swapWith({ value: '16777216.999999999', unit: 'token' }));
    expect(parsed).toMatchObject({ amount: { value: '16777216.999999999' } });
  });
});
