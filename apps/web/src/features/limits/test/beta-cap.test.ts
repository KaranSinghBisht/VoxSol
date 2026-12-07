import { describe, expect, it } from 'vitest';
import {
  BETA_CAP_INR,
  checkBetaCap,
  checkTransactionCap,
  valueInPaise,
  type Valuation,
} from '../beta-cap';
import { capMessage } from '../cap-message';

const RATE = 92.5;
/** 1 USDC and 1 SOL in base units, from the registry's decimals. */
const ONE_USDC = 1_000_000n;
const ONE_SOL = 1_000_000_000n;

function usdc(baseUnits: bigint, usdPrice: number | null = 1): Valuation {
  return { symbol: 'USDC', baseUnits, usdPrice, inrPerUsd: RATE };
}

describe('checkBetaCap', () => {
  it('is ₹10,000', () => {
    expect(BETA_CAP_INR).toBe(10_000);
  });

  it('allows exactly ₹10,000 and refuses a paisa more', () => {
    expect(checkBetaCap(1_000_000n)).toEqual({ ok: true, valuePaise: 1_000_000n });
    expect(checkBetaCap(1_000_001n)).toEqual({
      ok: false,
      reason: 'over_cap',
      valuePaise: 1_000_001n,
      capPaise: 1_000_000n,
    });
  });

  it('allows nothing at all, and refuses an unknown or negative value', () => {
    expect(checkBetaCap(0n).ok).toBe(true);
    expect(checkBetaCap(null)).toEqual({ ok: false, reason: 'value_unknown' });
    expect(checkBetaCap(-1n)).toEqual({ ok: false, reason: 'value_unknown' });
  });
});

describe('valueInPaise', () => {
  it('values base units with the registry decimals, in integers', () => {
    // 1.5 USDC at $1 and ₹92.50 is ₹138.75.
    expect(valueInPaise(usdc(1_500_000n))).toBe(13_875n);
    // 0.25 SOL at $73.24 is ₹1,693.675, shown and compared as ₹1,693.68.
    expect(
      valueInPaise({ symbol: 'SOL', baseUnits: ONE_SOL / 4n, usdPrice: 73.24, inrPerUsd: RATE }),
    ).toBe(169_368n);
  });

  it('puts the cap between two USDC amounts a base unit apart', () => {
    // ₹10,000 at ₹92.50 per USDC is 108.108108... USDC.
    expect(checkTransactionCap(usdc(108_108_108n)).ok).toBe(true);
    // ₹10,000.004985, shown as ₹10,000.00, fits; ₹10,000.005078, shown as ₹10,000.01, does not.
    expect(checkTransactionCap(usdc(108_108_162n))).toEqual({ ok: true, valuePaise: 1_000_000n });
    expect(checkTransactionCap(usdc(108_108_163n))).toMatchObject({
      ok: false,
      valuePaise: 1_000_001n,
    });
  });

  it('values the largest u64 amount without losing precision, and refuses more', () => {
    expect(valueInPaise(usdc(18_446_744_073_709_551_615n))).toBe(170_632_382_681_813_352n);
    expect(valueInPaise(usdc(18_446_744_073_709_551_616n))).toBeNull();
    expect(valueInPaise(usdc(-1n))).toBeNull();
  });

  it.each([
    ['the price is missing', usdc(ONE_USDC, null)],
    ['the rate is missing', { ...usdc(ONE_USDC), inrPerUsd: null }],
    ['the price is zero', usdc(ONE_USDC, 0)],
    ['the price is negative', usdc(ONE_USDC, -1)],
    ['the price is not a number', usdc(ONE_USDC, Number.NaN)],
    ['the price is infinite', usdc(ONE_USDC, Number.POSITIVE_INFINITY)],
    ['the rate is absurd', { ...usdc(ONE_USDC), inrPerUsd: 0.0925 }],
  ])('is unknown, and refused, when %s', (_label, valuation) => {
    expect(valueInPaise(valuation)).toBeNull();
    expect(checkTransactionCap(valuation)).toEqual({ ok: false, reason: 'value_unknown' });
  });

  it.each([
    ['USDC', 0.9, 1.1],
    ['USDT', 0.9, 1.1],
  ] as const)('accepts %s priced from $%s to $%s and nothing outside', (symbol, low, high) => {
    const at = (usdPrice: number) =>
      valueInPaise({ symbol, baseUnits: ONE_USDC, usdPrice, inrPerUsd: RATE });
    expect(at(low)).not.toBeNull();
    expect(at(high)).not.toBeNull();
    expect(at(0.8999)).toBeNull();
    expect(at(1.1001)).toBeNull();
  });

  it('refuses SOL at a price a broken feed would give, which would switch the cap off', () => {
    const sol = { symbol: 'SOL', baseUnits: 1_000n * ONE_SOL, inrPerUsd: RATE } as const;
    expect(checkTransactionCap({ ...sol, usdPrice: 0.0001 })).toEqual({
      ok: false,
      reason: 'value_unknown',
    });
    expect(checkTransactionCap({ ...sol, usdPrice: 73.24 }).ok).toBe(false);
  });
});

describe('capMessage', () => {
  const over = {
    ok: false,
    reason: 'over_cap',
    valuePaise: 1_850_000n,
    capPaise: 1_000_000n,
  } as const;
  const rates = { INR: RATE, EUR: 0.86 };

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
