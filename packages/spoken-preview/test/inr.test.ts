import { describe, expect, it } from 'vitest';
import { formatInr, inrToWords, type Language } from '../src/index';

describe('formatInr', () => {
  it.each([
    [125000, '₹1,25,000'],
    [1234.5, '₹1,234.50'],
    [10000000, '₹1,00,00,000'],
    [123456789, '₹12,34,56,789'],
    [0.84, '₹0.84'],
    [3812.237, '₹3,812.24'],
    [99.999, '₹100'],
    [0, '₹0'],
  ])('formats %d as %s', (value, expected) => {
    expect(formatInr(value)).toBe(expected);
  });

  it('never prints a negative zero', () => {
    expect(formatInr(-0)).toBe('₹0');
  });

  it.each([-1, -0.001, Number.NaN, Number.POSITIVE_INFINITY])('rejects %d', (value) => {
    expect(() => formatInr(value)).toThrow(RangeError);
  });
});

describe('inrToWords', () => {
  it.each<[number, Language, string]>([
    [125000, 'hi', 'एक लाख पच्चीस हज़ार रुपये'],
    [125000, 'en', 'one lakh twenty five thousand rupees'],
    [10000000, 'en', 'one crore rupees'],
    [10000000, 'hi', 'एक करोड़ रुपये'],
    [
      12345678.9,
      'en',
      'one crore twenty three lakh forty five thousand six hundred seventy eight rupees and ninety paise',
    ],
    [12345678.9, 'hi', 'एक करोड़ तेईस लाख पैंतालीस हज़ार छह सौ अठहत्तर रुपये और नब्बे पैसे'],
    [1234.5, 'en', 'one thousand two hundred thirty four rupees and fifty paise'],
    [1, 'en', 'one rupee'],
    [1, 'hi', 'एक रुपया'],
    [0.5, 'en', 'fifty paise'],
    [0.5, 'hi', 'पचास पैसे'],
    [0, 'en', 'zero rupees'],
    [0, 'hi', 'शून्य रुपये'],
  ])('reads %d in %s', (value, lang, expected) => {
    expect(inrToWords(value, lang)).toBe(expected);
  });

  it('never says "only"', () => {
    expect(inrToWords(500, 'en')).not.toMatch(/only/i);
  });

  it('rounds to whole paise first', () => {
    expect(inrToWords(2.499, 'en')).toBe('two rupees and fifty paise');
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('rejects %d', (value) => {
    expect(() => inrToWords(value, 'en')).toThrow(RangeError);
  });

  it('rejects an unsupported language', () => {
    expect(() => inrToWords(100, 'fr' as Language)).toThrow(RangeError);
  });
});
