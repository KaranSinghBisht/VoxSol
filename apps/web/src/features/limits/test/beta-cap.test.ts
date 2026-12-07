import { describe, expect, it } from 'vitest';
import { BETA_CAP_INR, checkBetaCap, valueInInr } from '../beta-cap';
import { capMessage } from '../cap-message';

describe('checkBetaCap', () => {
  it('is ₹10,000', () => {
    expect(BETA_CAP_INR).toBe(10_000);
  });

  it('allows exactly ₹10,000 and refuses a paisa more', () => {
    expect(checkBetaCap(10_000)).toEqual({ ok: true, valueInr: 10_000 });
    expect(checkBetaCap(10_000.01)).toEqual({
      ok: false,
      reason: 'over_cap',
      valueInr: 10_000.01,
      capInr: 10_000,
    });
  });

  it('allows a value the screen would show as ₹10,000.00, and refuses ₹10,000.01', () => {
    // 10,000.005 is 10,000.00499... as a double, which rounds down, as on screen.
    expect(checkBetaCap(10_000.004).ok).toBe(true);
    expect(checkBetaCap(10_000.005).ok).toBe(true);
    expect(checkBetaCap(10_000.006).ok).toBe(false);
  });

  it('does not refuse ₹10,000 that floating point puts a hair above', () => {
    const hairAbove = (10_000 / 128.629) * 128.629;
    expect(hairAbove).toBeGreaterThan(10_000);
    expect(checkBetaCap(hairAbove).ok).toBe(true);
  });

  it('allows nothing at all', () => {
    expect(checkBetaCap(0).ok).toBe(true);
  });

  it.each([
    ['no value', null],
    ['not a number', Number.NaN],
    ['an infinite value', Number.POSITIVE_INFINITY],
    ['a negative value', -1],
  ])('refuses %s as unknown', (_label, value) => {
    expect(checkBetaCap(value)).toEqual({ ok: false, reason: 'value_unknown' });
  });
});

describe('valueInInr', () => {
  it('values tokens at the USD price times the rupee rate', () => {
    expect(valueInInr({ amount: '1.5', usdPrice: 1, inrPerUsd: 92.5 })).toBe(138.75);
  });

  it.each([
    ['the price is missing', { amount: '1', usdPrice: null, inrPerUsd: 92.5 }],
    ['the rate is missing', { amount: '1', usdPrice: 73.24, inrPerUsd: null }],
    ['the price is zero', { amount: '1', usdPrice: 0, inrPerUsd: 92.5 }],
    ['the amount is not a number', { amount: 'lots', usdPrice: 1, inrPerUsd: 92.5 }],
  ])('is null when %s, so the cap refuses', (_label, valuation) => {
    expect(valueInInr(valuation)).toBeNull();
    expect(checkBetaCap(valueInInr(valuation)).ok).toBe(false);
  });

  it('puts a send of 108.1 USDC at ₹92.50 under the cap and 108.2 USDC over it', () => {
    const rate = { usdPrice: 1, inrPerUsd: 92.5 };
    expect(checkBetaCap(valueInInr({ amount: '108.1', ...rate })).ok).toBe(true);
    expect(checkBetaCap(valueInInr({ amount: '108.2', ...rate })).ok).toBe(false);
  });
});

describe('capMessage', () => {
  const over = { ok: false, reason: 'over_cap', valueInr: 18_500, capInr: 10_000 } as const;
  const rates = { INR: 92.5, EUR: 0.86 };

  it('states the cap and the value in rupees to a rupee user', () => {
    expect(capMessage(over, 'INR', rates)).toEqual({
      key: 'over_cap',
      amounts: { cap: 10_000, value: 18_500 },
    });
  });

  it('states the cap in rupees with its value in euros to a euro user', () => {
    const message = capMessage(over, 'EUR', rates);
    expect(message).toMatchObject({ key: 'over_cap_converted', currency: 'EUR' });
    if (message.key !== 'over_cap_converted') return;
    expect(message.amounts.cap).toBe(10_000);
    expect(message.amounts.capLocal).toBeCloseTo(92.97, 2);
    expect(message.amounts.valueLocal).toBeCloseTo(172, 2);
  });

  it('converts through the dollar for a dollar user, who has no rate of their own', () => {
    const message = capMessage(over, 'USD', rates);
    expect(message).toMatchObject({ key: 'over_cap_converted', currency: 'USD' });
    if (message.key !== 'over_cap_converted') return;
    expect(message.amounts.capLocal).toBeCloseTo(108.11, 2);
    expect(message.amounts.valueLocal).toBeCloseTo(200, 2);
  });

  it('falls back to rupees when the rate for the currency is missing', () => {
    expect(capMessage(over, 'GBP', rates)).toEqual({
      key: 'over_cap',
      amounts: { cap: 10_000, value: 18_500 },
    });
  });

  it('says prices are unavailable when the value is unknown', () => {
    expect(capMessage({ ok: false, reason: 'value_unknown' }, 'EUR', rates)).toEqual({
      key: 'value_unknown',
    });
  });
});
