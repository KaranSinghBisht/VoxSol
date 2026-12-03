import { describe, expect, it } from 'vitest';
import {
  BASE_UNITS_FAILURES,
  U64_MAX,
  baseUnitsToDecimal,
  isTokenDecimals,
  resolveBaseUnits,
  type BaseUnitsFailure,
} from '../src/index';

const SOL_DECIMALS = 9;
const USDC_DECIMALS = 6;

const ok = (baseUnits: bigint) => ({ ok: true, baseUnits });
const fails = (reason: BaseUnitsFailure) => ({ ok: false, reason });

describe('resolveBaseUnits: the audit cases', () => {
  it('refuses 0.0000000001 SOL, which is below one lamport', () => {
    expect(resolveBaseUnits('0.0000000001', SOL_DECIMALS)).toEqual(fails('too_precise'));
  });

  it('refuses 1e100 SOL, written with an exponent or in full', () => {
    expect(resolveBaseUnits('1e100', SOL_DECIMALS)).toEqual(fails('malformed'));
    expect(resolveBaseUnits(`1${'0'.repeat(100)}`, SOL_DECIMALS)).toEqual(fails('above_u64_max'));
  });

  it('keeps 16777216.999999999 SOL exact instead of rounding it to 16777217', () => {
    expect(resolveBaseUnits('16777216.999999999', SOL_DECIMALS)).toEqual(ok(16777216999999999n));
  });
});

describe('resolveBaseUnits: the mint precision', () => {
  it.each<[string, number, bigint]>([
    ['0.000000001', SOL_DECIMALS, 1n],
    ['1.123456789', SOL_DECIMALS, 1123456789n],
    ['0.5', SOL_DECIMALS, 500000000n],
    ['1000.01', SOL_DECIMALS, 1000010000000n],
    ['0.000001', USDC_DECIMALS, 1n],
    ['41.236612', USDC_DECIMALS, 41236612n],
    ['200', USDC_DECIMALS, 200000000n],
    ['7', 0, 7n],
  ])('resolves %s with %i decimals exactly', (value, decimals, expected) => {
    expect(resolveBaseUnits(value, decimals)).toEqual(ok(expected));
  });

  it.each<[string, number]>([
    ['0.0000000001', SOL_DECIMALS],
    ['1.1234567891', SOL_DECIMALS],
    ['0.0000001', USDC_DECIMALS],
    ['41.2366121', USDC_DECIMALS],
    ['0.5', 0],
  ])('refuses %s with %i decimals as too precise', (value, decimals) => {
    expect(resolveBaseUnits(value, decimals)).toEqual(fails('too_precise'));
  });

  it('does not count trailing zeros as precision', () => {
    expect(resolveBaseUnits('0.0000000010', SOL_DECIMALS)).toEqual(ok(1n));
    expect(resolveBaseUnits('2.5000000', USDC_DECIMALS)).toEqual(ok(2500000n));
  });
});

describe('resolveBaseUnits: the u64 limit', () => {
  it('accepts exactly U64_MAX base units', () => {
    expect(U64_MAX).toBe(18446744073709551615n);
    expect(resolveBaseUnits('18446744073709551615', 0)).toEqual(ok(U64_MAX));
    expect(resolveBaseUnits('18446744073.709551615', SOL_DECIMALS)).toEqual(ok(U64_MAX));
  });

  it('refuses one base unit more', () => {
    expect(resolveBaseUnits('18446744073709551616', 0)).toEqual(fails('above_u64_max'));
    expect(resolveBaseUnits('18446744073.709551616', SOL_DECIMALS)).toEqual(fails('above_u64_max'));
    expect(resolveBaseUnits('99999999999999999999', 0)).toEqual(fails('above_u64_max'));
  });
});

describe('resolveBaseUnits: zero and malformed input', () => {
  it.each(['0', '0.0', '0.000000000', '0.0000000000'])('calls %s zero', (value) => {
    expect(resolveBaseUnits(value, SOL_DECIMALS)).toEqual(fails('zero'));
  });

  it.each([
    '',
    ' 1',
    '1 ',
    '-1',
    '+1',
    '1e9',
    '0x10',
    '01',
    '00.5',
    '.5',
    '5.',
    '1..5',
    '1.2.3',
    '1,000',
    '१',
    '１',
    'NaN',
    'Infinity',
  ])('calls %j malformed', (value) => {
    expect(resolveBaseUnits(value, SOL_DECIMALS)).toEqual(fails('malformed'));
  });

  it('lists every failure it can return', () => {
    expect([...BASE_UNITS_FAILURES]).toEqual(['malformed', 'zero', 'too_precise', 'above_u64_max']);
  });

  it.each([-1, 1.5, 256, Number.NaN])('throws on %d decimals, a bug in the caller', (decimals) => {
    expect(() => resolveBaseUnits('1', decimals)).toThrow(RangeError);
  });
});

describe('baseUnitsToDecimal', () => {
  it.each<[bigint, number, string]>([
    [1000010000000n, SOL_DECIMALS, '1000.01'],
    [16777216999999999n, SOL_DECIMALS, '16777216.999999999'],
    [5000n, SOL_DECIMALS, '0.000005'],
    [1n, SOL_DECIMALS, '0.000000001'],
    [2500000n, USDC_DECIMALS, '2.5'],
    [200000000n, USDC_DECIMALS, '200'],
    [0n, SOL_DECIMALS, '0'],
    [U64_MAX, 0, '18446744073709551615'],
  ])('writes %s with %i decimals as %s', (baseUnits, decimals, expected) => {
    expect(baseUnitsToDecimal(baseUnits, decimals)).toBe(expected);
  });

  it('round-trips with resolveBaseUnits', () => {
    for (const baseUnits of [1n, 999n, 1000n, 123456789n, 1000010000000n, U64_MAX]) {
      for (const decimals of [0, USDC_DECIMALS, SOL_DECIMALS, 18]) {
        const decimal = baseUnitsToDecimal(baseUnits, decimals);
        expect(resolveBaseUnits(decimal, decimals)).toEqual(ok(baseUnits));
      }
    }
  });

  it('rejects negative base units and invalid decimals', () => {
    expect(() => baseUnitsToDecimal(-1n, SOL_DECIMALS)).toThrow(RangeError);
    expect(() => baseUnitsToDecimal(1n, 256)).toThrow(RangeError);
  });
});

describe('isTokenDecimals', () => {
  it('accepts whole numbers from 0 to 255 only', () => {
    expect([0, 6, 9, 255].every(isTokenDecimals)).toBe(true);
    expect([-1, 256, 1.5, Number.NaN, '9', 9n, null].some(isTokenDecimals)).toBe(false);
  });
});
