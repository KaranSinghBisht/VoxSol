import { describe, expect, it } from 'vitest';
import { groupDecimal, roundForSpeech } from '../src/decimal';
import type { TokenRounding } from '../src/index';

const SOL = 9;
const USDC = 6;

describe('roundForSpeech: 4 significant digits below 1,000 tokens', () => {
  it.each<[bigint, number, TokenRounding, bigint]>([
    // 0.12341 SOL keeps 0.1234 down and 0.1235 up.
    [123_410_000n, SOL, 'down', 123_400_000n],
    [123_410_000n, SOL, 'up', 123_500_000n],
    // 41.236612 USDC: 41.23 down, 41.24 up.
    [41_236_612n, USDC, 'down', 41_230_000n],
    [41_236_612n, USDC, 'up', 41_240_000n],
    // 999.96 USDC rounds up across 1,000.
    [999_960_000n, USDC, 'up', 1_000_000_000n],
    [999_960_000n, USDC, 'down', 999_900_000n],
    // Four significant digits or fewer are already exact.
    [5000n, SOL, 'up', 5000n],
    [500_000_000n, SOL, 'up', 500_000_000n],
    [1n, SOL, 'down', 1n],
  ])('rounds %s base units (%i decimals) %s to %s', (baseUnits, decimals, rounding, expected) => {
    expect(roundForSpeech(baseUnits, decimals, rounding)).toBe(expected);
  });
});

describe('roundForSpeech: whole tokens from 1,000 up', () => {
  it.each<[bigint, number, TokenRounding, bigint]>([
    // The audit's 1000.01 SOL: 1001 up, 1000 down.
    [1_000_010_000_000n, SOL, 'up', 1_001_000_000_000n],
    [1_000_010_000_000n, SOL, 'down', 1_000_000_000_000n],
    // The audit's 16777216.999999999 SOL never becomes 16777217 when rounded down.
    [16_777_216_999_999_999n, SOL, 'down', 16_777_216_000_000_000n],
    [150_000_000_000n, USDC, 'up', 150_000_000_000n],
    [2n ** 64n - 1n, 0, 'up', 2n ** 64n - 1n],
  ])('rounds %s base units (%i decimals) %s to %s', (baseUnits, decimals, rounding, expected) => {
    expect(roundForSpeech(baseUnits, decimals, rounding)).toBe(expected);
  });

  it('never moves an amount the wrong way', () => {
    for (const baseUnits of [1n, 12_345n, 99_999n, 1_000_010_000_000n, 16_777_216_999_999_999n]) {
      expect(roundForSpeech(baseUnits, SOL, 'up') >= baseUnits).toBe(true);
      expect(roundForSpeech(baseUnits, SOL, 'down') <= baseUnits).toBe(true);
    }
  });
});

describe('groupDecimal', () => {
  it.each([
    ['0', '0'],
    ['1000.01', '1,000.01'],
    ['125000', '1,25,000'],
    ['16777216.999999999', '1,67,77,216.999999999'],
    ['18446744073709551615', '1,84,46,74,40,73,70,95,51,615'],
    ['0.000005', '0.000005'],
  ])('groups %s as %s, keeping every digit', (decimal, expected) => {
    expect(groupDecimal(decimal)).toBe(expected);
  });
});
