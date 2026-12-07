import { describe, expect, it } from 'vitest';
import {
  NO_PRICES,
  paiseOf,
  resolveSendAmount,
  rupeesText,
  valuationOf,
  type PriceSnapshot,
} from '../amount';

const PRICES: PriceSnapshot = { usdPrices: { SOL: 80, USDC: 1, USDT: 1 }, inrPerUsd: 90 };

describe('resolveSendAmount', () => {
  it('reads a token amount exactly, with no price needed', () => {
    expect(resolveSendAmount({ value: '0.05', unit: 'token' }, 'SOL', NO_PRICES)).toEqual({
      ok: true,
      baseUnits: 50_000_000n,
    });
    expect(resolveSendAmount({ value: '1.000001', unit: 'token' }, 'USDC', NO_PRICES)).toEqual({
      ok: true,
      baseUnits: 1_000_001n,
    });
  });

  it('refuses a token amount finer than one base unit, or zero', () => {
    const finer = resolveSendAmount({ value: '0.0000001', unit: 'token' }, 'USDC', NO_PRICES);
    expect(finer).toEqual({ ok: false, reason: 'amount_invalid' });
    expect(resolveSendAmount({ value: '0', unit: 'token' }, 'SOL', NO_PRICES)).toEqual({
      ok: false,
      reason: 'amount_invalid',
    });
  });

  it('converts rupees at the price and the rate, rounded down', () => {
    // ₹500 / (₹90 a USDC) = 5.5555... USDC, down to 5.555555.
    expect(resolveSendAmount({ value: '500', unit: 'inr' }, 'USDC', PRICES)).toEqual({
      ok: true,
      baseUnits: 5_555_555n,
    });
    // ₹7,200 is exactly 1 SOL at $80 and ₹90.
    expect(resolveSendAmount({ value: '7200', unit: 'inr' }, 'SOL', PRICES)).toEqual({
      ok: true,
      baseUnits: 1_000_000_000n,
    });
  });

  it('converts dollars at the price alone', () => {
    expect(resolveSendAmount({ value: '20', unit: 'usd' }, 'SOL', PRICES)).toEqual({
      ok: true,
      baseUnits: 250_000_000n,
    });
  });

  it('never values the result above what was asked for', () => {
    for (const value of ['1', '99.99', '500', '1234.56', '9999.99']) {
      const amount = resolveSendAmount({ value, unit: 'inr' }, 'SOL', PRICES);
      if (!amount.ok) throw new Error(amount.reason);
      const paise = paiseOf('SOL', amount.baseUnits, PRICES) ?? 0n;
      expect(paise).toBeLessThanOrEqual(BigInt(Math.round(Number(value) * 100)));
    }
  });

  it('refuses rupees without a usable price or rate, and paise finer than a paisa', () => {
    const noSol = { ...PRICES, usdPrices: { ...PRICES.usdPrices, SOL: null } };
    expect(resolveSendAmount({ value: '500', unit: 'inr' }, 'SOL', noSol)).toEqual({
      ok: false,
      reason: 'value_unknown',
    });
    const brokenRate = { ...PRICES, inrPerUsd: 10 };
    expect(resolveSendAmount({ value: '500', unit: 'inr' }, 'SOL', brokenRate)).toEqual({
      ok: false,
      reason: 'value_unknown',
    });
    expect(resolveSendAmount({ value: '1.005', unit: 'inr' }, 'SOL', PRICES)).toEqual({
      ok: false,
      reason: 'amount_invalid',
    });
  });

  it('values a stablecoin below its band at the floor, so the cap only gets stricter', () => {
    const depegged = { ...PRICES, usdPrices: { ...PRICES.usdPrices, USDC: 0.5 } };
    // At the 0.9 floor, ₹81 is exactly 1 USDC.
    expect(resolveSendAmount({ value: '81', unit: 'inr' }, 'USDC', depegged)).toEqual({
      ok: true,
      baseUnits: 1_000_000n,
    });
  });
});

describe('rupeesText and valuationOf', () => {
  it('writes paise as rupees with two decimals', () => {
    expect(rupeesText(1_850_000n)).toBe('18500.00');
    expect(rupeesText(4n)).toBe('0.04');
    expect(rupeesText(0n)).toBe('0.00');
  });

  it('values a registry mint in rupees, and nothing else', () => {
    expect(valuationOf('So11111111111111111111111111111111111111112', 50_000_000n, PRICES)).toEqual(
      {
        amount: 360,
        currency: 'INR',
      },
    );
    expect(valuationOf('11111111111111111111111111111111', 1n, PRICES)).toBeNull();
    expect(valuationOf('So11111111111111111111111111111111111111112', 1n, NO_PRICES)).toBeNull();
  });
});
