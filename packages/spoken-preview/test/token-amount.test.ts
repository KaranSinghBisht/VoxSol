import { describe, expect, it } from 'vitest';
import {
  formatTokenAmount,
  tokenAmountToWords,
  type Language,
  type TokenAmount,
  type TokenRounding,
} from '../src/index';
import { digitsToWords } from '../src/numbers';
import { UNKNOWN_MINT, mintOf } from './fixtures';

const sol = (baseUnits: bigint): TokenAmount => ({ mint: mintOf('SOL'), baseUnits });
const usdc = (baseUnits: bigint): TokenAmount => ({ mint: mintOf('USDC'), baseUnits });
const usdt = (baseUnits: bigint): TokenAmount => ({ mint: mintOf('USDT'), baseUnits });

/** An amount as an untyped caller might still build it, with fields the API no longer takes. */
const loose = (fields: Record<string, unknown>): TokenAmount => fields as unknown as TokenAmount;

describe('formatTokenAmount: exact, for screens', () => {
  it.each<[TokenAmount, string]>([
    [sol(500_000_000n), '0.5 SOL'],
    [sol(1_000_010_000_000n), '1,000.01 SOL'],
    [sol(5000n), '0.000005 SOL'],
    [sol(123_456_789n), '0.123456789 SOL'],
    [usdc(41_236_612n), '41.236612 USDC'],
    [usdc(125_000_400_000n), '1,25,000.4 USDC'],
    [usdt(10_000_000n), '10 USDT'],
    [sol(0n), '0 SOL'],
    [usdc(2n ** 64n - 1n), '1,84,46,74,40,73,709.551615 USDC'],
  ])('formats %o as %s', (amount, expected) => {
    expect(formatTokenAmount(amount)).toBe(expected);
  });

  it('rejects bad input', () => {
    expect(() => formatTokenAmount({ ...sol(1n), mint: UNKNOWN_MINT })).toThrow(RangeError);
    expect(() => formatTokenAmount(sol(-1n))).toThrow(RangeError);
    expect(() => formatTokenAmount(loose({ ...sol(1n), decimals: 9 }))).toThrow(TypeError);
    expect(() => formatTokenAmount({ ...sol(1n), baseUnits: 1 as unknown as bigint })).toThrow(
      TypeError,
    );
  });
});

describe('tokenAmountToWords: exact when it can be', () => {
  it.each<[TokenAmount, Language, string]>([
    [sol(500_000_000n), 'en', 'zero point five Sol'],
    [sol(500_000_000n), 'hi', 'शून्य दशमलव पांच सोल'],
    [usdc(41_200_000n), 'en', 'forty one point two U S D C'],
    [usdc(41_200_000n), 'hi', 'इकतालीस दशमलव दो यू एस डी सी'],
    [usdt(10_000_000n), 'en', 'ten U S D T'],
    [usdt(10_000_000n), 'hi', 'दस यू एस डी टी'],
    [sol(2_050_000_000n), 'en', 'two point zero five Sol'],
    [sol(2_050_000_000n), 'hi', 'दो दशमलव शून्य पांच सोल'],
    [usdc(150_000_000_000n), 'hi', 'एक लाख पचास हज़ार यू एस डी सी'],
    [usdt(20_000_000_000_000n), 'en', 'two crore U S D T'],
    [sol(0n), 'en', 'zero Sol'],
  ])('reads %o in %s with no bound', (amount, lang, expected) => {
    expect(tokenAmountToWords(amount, lang, 'up')).toBe(expected);
    expect(tokenAmountToWords(amount, lang, 'down')).toBe(expected);
  });

  it('reads the largest USDC amount a u64 holds in lakh and crore', () => {
    expect(tokenAmountToWords(usdc(2n ** 64n - 1n), 'en', 'up')).toBe(
      'at most eighteen lakh forty four thousand six hundred seventy four crore forty lakh seventy three thousand seven hundred ten U S D C',
    );
  });

  // No registry token has few enough decimals to reach 20 whole digits, so this reads the digits directly.
  it('reads a 20-digit whole amount by stacking crore', () => {
    expect(digitsToWords('18446744073709551615', 'en')).toBe(
      'one lakh eighty four thousand four hundred sixty seven crore forty four lakh seven thousand three hundred seventy crore ninety five lakh fifty one thousand six hundred fifteen',
    );
  });
});

describe('tokenAmountToWords: says which way it rounded', () => {
  it.each<[TokenAmount, TokenRounding, Language, string]>([
    [sol(1_000_010_000_000n), 'up', 'en', 'at most one thousand and one Sol'],
    [sol(1_000_010_000_000n), 'up', 'hi', 'ज़्यादा से ज़्यादा एक हज़ार और एक सोल'],
    [sol(1_000_010_000_000n), 'down', 'en', 'at least one thousand Sol'],
    [sol(1_000_010_000_000n), 'down', 'hi', 'कम से कम एक हज़ार सोल'],
    [usdc(41_236_600n), 'down', 'en', 'at least forty one point two three U S D C'],
    [usdc(41_231_100n), 'up', 'en', 'at most forty one point two four U S D C'],
    [sol(3_141_590_000n), 'up', 'en', 'at most three point one four two Sol'],
    [sol(12_345n), 'up', 'en', 'at most zero point zero zero zero zero one two three five Sol'],
    [usdc(999_960_000n), 'up', 'en', 'at most one thousand U S D C'],
    [usdc(999_960_000n), 'down', 'en', 'at least nine hundred ninety nine point nine U S D C'],
    [usdc(1_234_560_000n), 'up', 'en', 'at most one thousand two hundred thirty five U S D C'],
  ])('reads %o rounded %s in %s', (amount, rounding, lang, expected) => {
    expect(tokenAmountToWords(amount, lang, rounding)).toBe(expected);
  });

  it('keeps speech free of digits', () => {
    expect(tokenAmountToWords(sol(16_777_216_999_999_999n), 'en', 'down')).toBe(
      'at least one crore sixty seven lakh seventy seven thousand two hundred sixteen Sol',
    );
  });

  it('rejects unknown mints, caller decimals, bad amounts, languages and rounding', () => {
    expect(() => tokenAmountToWords({ ...sol(1n), mint: UNKNOWN_MINT }, 'en', 'up')).toThrow(
      RangeError,
    );
    expect(() => tokenAmountToWords(loose({ ...usdc(1n), decimals: 9 }), 'en', 'up')).toThrow(
      TypeError,
    );
    expect(() => tokenAmountToWords(sol(-1n), 'en', 'up')).toThrow(RangeError);
    expect(() => tokenAmountToWords(sol(1n), 'ta' as Language, 'up')).toThrow(RangeError);
    expect(() => tokenAmountToWords(sol(1n), 'en', 'nearest' as TokenRounding)).toThrow(RangeError);
  });
});
