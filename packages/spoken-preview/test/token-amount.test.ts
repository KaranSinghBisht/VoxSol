import { describe, expect, it } from 'vitest';
import {
  formatTokenAmount,
  tokenAmountToWords,
  type Language,
  type Ticker,
  type TokenRounding,
} from '../src/index';

describe('tokenAmountToWords', () => {
  it.each<[number, Ticker, Language, string]>([
    [0.5, 'SOL', 'en', 'zero point five Sol'],
    [0.5, 'SOL', 'hi', 'शून्य दशमलव पांच सोल'],
    [41.2, 'USDC', 'en', 'forty one point two U S D C'],
    [41.2, 'USDC', 'hi', 'इकतालीस दशमलव दो यू एस डी सी'],
    [10, 'USDT', 'en', 'ten U S D T'],
    [10, 'USDT', 'hi', 'दस यू एस डी टी'],
  ])('reads %d %s in %s', (amount, symbol, lang, expected) => {
    expect(tokenAmountToWords(amount, symbol, lang)).toBe(expected);
  });

  it('keeps at most 4 significant digits below 1,000', () => {
    expect(tokenAmountToWords(3.14159, 'SOL', 'en')).toBe('three point one four two Sol');
    expect(tokenAmountToWords(123.456, 'SOL', 'en')).toBe(
      'one hundred twenty three point five Sol',
    );
    expect(tokenAmountToWords(0.000012345, 'SOL', 'en')).toBe(
      'zero point zero zero zero zero one two three five Sol',
    );
  });

  it('reads decimals digit by digit', () => {
    expect(tokenAmountToWords(2.05, 'SOL', 'en')).toBe('two point zero five Sol');
    expect(tokenAmountToWords(2.05, 'SOL', 'hi')).toBe('दो दशमलव शून्य पांच सोल');
  });

  it('drops decimals from 1,000 up, in lakh and crore', () => {
    expect(tokenAmountToWords(1234.56, 'USDC', 'en')).toBe(
      'one thousand two hundred thirty five U S D C',
    );
    expect(tokenAmountToWords(150000.4, 'USDC', 'en')).toBe('one lakh fifty thousand U S D C');
    expect(tokenAmountToWords(150000.4, 'USDC', 'hi')).toBe('एक लाख पचास हज़ार यू एस डी सी');
    expect(tokenAmountToWords(20000000, 'USDT', 'en')).toBe('two crore U S D T');
  });

  it('treats an amount that rounds up to 1,000 as whole', () => {
    expect(tokenAmountToWords(999.96, 'SOL', 'en')).toBe('one thousand Sol');
  });

  it('rounds in the direction it is told', () => {
    expect(tokenAmountToWords(41.2366, 'USDC', 'en', 'down')).toBe(
      'forty one point two three U S D C',
    );
    expect(tokenAmountToWords(41.2366, 'USDC', 'hi', 'down')).toBe(
      'इकतालीस दशमलव दो तीन यू एस डी सी',
    );
    expect(tokenAmountToWords(41.2311, 'USDC', 'en', 'up')).toBe(
      'forty one point two four U S D C',
    );
  });

  it('never says a negative zero', () => {
    expect(tokenAmountToWords(-0, 'SOL', 'en')).toBe('zero Sol');
  });

  it('rejects unknown tickers, bad amounts, languages and rounding', () => {
    expect(() => tokenAmountToWords(1, 'BONK' as Ticker, 'en')).toThrow(RangeError);
    expect(() => tokenAmountToWords(-1, 'SOL', 'en')).toThrow(RangeError);
    expect(() => tokenAmountToWords(Number.NaN, 'SOL', 'en')).toThrow(RangeError);
    expect(() => tokenAmountToWords(1, 'SOL', 'ta' as Language)).toThrow(RangeError);
    expect(() => tokenAmountToWords(1, 'SOL', 'en', 'sideways' as TokenRounding)).toThrow(
      RangeError,
    );
  });
});

describe('formatTokenAmount', () => {
  it.each<[number, Ticker, string]>([
    [0.5, 'SOL', '0.5 SOL'],
    [41.2, 'USDC', '41.2 USDC'],
    [0.123456, 'SOL', '0.1235 SOL'],
    [1234.5, 'USDT', '1,235 USDT'],
    [125000.4, 'USDC', '1,25,000 USDC'],
  ])('formats %d %s as %s', (amount, symbol, expected) => {
    expect(formatTokenAmount(amount, symbol)).toBe(expected);
  });

  it.each<[number, TokenRounding, string]>([
    [41.2366, 'down', '41.23 USDC'],
    [41.2366, 'up', '41.24 USDC'],
    [41.2366, 'nearest', '41.24 USDC'],
    [0.12341, 'up', '0.1235 USDC'],
    [0.12349, 'down', '0.1234 USDC'],
    [1234.2, 'up', '1,235 USDC'],
    [1234.9, 'down', '1,234 USDC'],
    [999.96, 'up', '1,000 USDC'],
    [999.96, 'down', '999.9 USDC'],
  ])('rounds %d %s to %s', (amount, rounding, expected) => {
    expect(formatTokenAmount(amount, 'USDC', rounding)).toBe(expected);
  });

  it('never prints a negative zero', () => {
    expect(formatTokenAmount(-0, 'SOL')).toBe('0 SOL');
  });

  it.each([-1, -0.001, Number.NaN, Number.POSITIVE_INFINITY])('rejects the amount %d', (amount) => {
    expect(() => formatTokenAmount(amount, 'SOL')).toThrow(RangeError);
  });

  it('rejects unknown tickers', () => {
    expect(() => formatTokenAmount(1, 'BONK' as Ticker)).toThrow(RangeError);
  });
});
