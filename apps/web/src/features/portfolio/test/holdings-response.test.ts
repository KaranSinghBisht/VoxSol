import { describe, expect, it } from 'vitest';
import type { AllowanceHoldings, Holdings } from '../holdings';
import { readAsOf, readHoldingsResponse } from '../holdings-response';

const HOLDINGS: Holdings = {
  currency: 'INR',
  fxDate: '2026-12-02',
  total: 18900,
  change24hPct: -1.5,
  partial: true,
  pricesUnavailable: false,
  tokens: [
    { symbol: 'SOL', amount: '1', price: 18000, value: 18000, change24hPct: -1.6 },
    { symbol: 'USDC', amount: '10', price: 90, value: 900, change24hPct: 0 },
    { symbol: 'USDT', amount: '5.25', price: null, value: null, change24hPct: null },
  ],
  allowance: { state: 'none' },
};

/** What the server sends, as the client receives it. */
const body = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

describe('readAsOf', () => {
  it('reads when the balances were read from the chain', () => {
    const asOf = '2026-12-03T10:00:00.000Z';
    expect(readAsOf(body({ ...HOLDINGS, asOf }))).toBe(Date.parse(asOf));
  });

  it.each([
    ['a body without it', HOLDINGS],
    ['a time that is not a date', { ...HOLDINGS, asOf: 'soon' }],
    ['a number', { ...HOLDINGS, asOf: 1_764_756_000_000 }],
    ['a small number, which JavaScript would read as a year', { ...HOLDINGS, asOf: 5 }],
    ['a body that is not an object', 'nope'],
    ['no body', null],
  ])('is null for %s', (_label, value) => {
    expect(readAsOf(body(value))).toBeNull();
  });
});

describe('readHoldingsResponse', () => {
  it('reads holdings in the currency asked for', () => {
    expect(readHoldingsResponse(body(HOLDINGS), 'INR')).toEqual(HOLDINGS);
  });

  it('reads an empty wallet', () => {
    const empty = { ...HOLDINGS, total: 0, change24hPct: null, partial: false, tokens: [] };
    expect(readHoldingsResponse(body(empty), 'INR')).toEqual(empty);
  });

  it('reads balances without prices, valued in no rate', () => {
    const unpriced: Holdings = {
      ...HOLDINGS,
      fxDate: null,
      total: null,
      change24hPct: null,
      pricesUnavailable: true,
      tokens: [{ symbol: 'SOL', amount: '1', price: null, value: null, change24hPct: null }],
    };
    expect(readHoldingsResponse(body(unpriced), 'INR')).toEqual(unpriced);
  });

  it.each([
    ['nothing in one', { state: 'none' }],
    ['one that could not be read', { state: 'unavailable' }],
    [
      'money in one',
      {
        state: 'held',
        value: 180,
        tokens: [{ symbol: 'USDC', amount: '2', price: 90, value: 180, change24hPct: 0 }],
      },
    ],
    [
      'money in one without a price',
      {
        state: 'held',
        value: null,
        tokens: [{ symbol: 'USDT', amount: '2', price: null, value: null, change24hPct: null }],
      },
    ],
  ] satisfies [string, AllowanceHoldings][])('reads the AI allowance: %s', (_label, allowance) => {
    const holdings: Holdings = { ...HOLDINGS, allowance };
    expect(readHoldingsResponse(body(holdings), 'INR')).toEqual(holdings);
  });

  // Read as "none", any of these would quietly drop the user's money from the screen.
  it.each([
    ['a body that does not say', undefined],
    ['null', null],
    ['a state it does not know', { state: 'empty' }],
    ['money with no value given', { state: 'held', tokens: HOLDINGS.tokens }],
    ['money whose value is a string', { state: 'held', value: '180', tokens: HOLDINGS.tokens }],
    ['money with no tokens', { state: 'held', value: 180, tokens: [] }],
    ['money with no token list', { state: 'held', value: 180 }],
    [
      'money with a malformed token',
      { state: 'held', value: 180, tokens: [{ ...HOLDINGS.tokens[0], amount: 1 }] },
    ],
  ])('refuses %s for the AI allowance', (_label, allowance) => {
    expect(readHoldingsResponse(body({ ...HOLDINGS, allowance }), 'INR')).toBeNull();
  });

  it('refuses holdings in another currency, such as an answer to an earlier choice', () => {
    expect(readHoldingsResponse(body(HOLDINGS), 'USD')).toBeNull();
  });

  it.each([
    ['null', null],
    ['an array', [HOLDINGS]],
    ['an error body', { error: 'upstream_unavailable' }],
    ['a total that is a string', { ...HOLDINGS, total: '18900' }],
    ['a missing partial flag', { ...HOLDINGS, partial: undefined }],
    ['a missing prices flag', { ...HOLDINGS, pricesUnavailable: undefined }],
    ['an fxDate that is a number', { ...HOLDINGS, fxDate: 20261202 }],
    ['tokens that are not a list', { ...HOLDINGS, tokens: {} }],
  ])('refuses %s', (_label, value) => {
    expect(readHoldingsResponse(body(value), 'INR')).toBeNull();
  });

  it.each([
    ['an unknown symbol', { symbol: 'BONK' }],
    ['a numeric amount', { amount: 1 }],
    ['an amount in exponent form', { amount: '1e21' }],
    ['a negative amount', { amount: '-1' }],
    ['a value that is a string', { value: '900' }],
    ['a change that is missing', { change24hPct: undefined }],
  ])('refuses a token with %s', (_label, change) => {
    const [first, ...rest] = HOLDINGS.tokens;
    const tokens = [{ ...first, ...change }, ...rest];
    expect(readHoldingsResponse(body({ ...HOLDINGS, tokens }), 'INR')).toBeNull();
  });

  it.each([
    ['null', null],
    ['a word', 'SOL'],
    ['a list', []],
  ])('refuses a token that is %s', (_label, token) => {
    expect(readHoldingsResponse(body({ ...HOLDINGS, tokens: [token] }), 'INR')).toBeNull();
  });
});
