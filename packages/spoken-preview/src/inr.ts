import { assertNoAddressLike } from './guard';
import { roundToPaise, wordsConverter } from './numbers';
import { assertLanguage, nonNegative, type Language } from './types';

const INR_WHOLE = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const INR_PAISE = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Rupees with Indian grouping. Whole amounts drop the decimals:
 * 125000 gives "₹1,25,000" and 1234.5 gives "₹1,234.50".
 * Throws on negative, NaN or infinite values.
 */
export function formatInr(value: number): string {
  const rounded = roundToPaise(nonNegative(value, 'value'));
  const text = Number.isInteger(rounded) ? INR_WHOLE.format(rounded) : INR_PAISE.format(rounded);
  return assertNoAddressLike(text);
}

/**
 * Rupees in words, without "only": 125000 gives "one lakh twenty five
 * thousand rupees" in English and "एक लाख पच्चीस हज़ार रुपये" in Hindi.
 * Amounts under a rupee are read in paise.
 */
export function inrToWords(value: number, lang: Language): string {
  assertLanguage(lang);
  const rounded = roundToPaise(nonNegative(value, 'value'));
  const words = wordsConverter(lang).convert(rounded, {
    currency: true,
    doNotAddOnly: true,
    ignoreZeroCurrency: rounded > 0 && rounded < 1,
    casing: 'lower',
  });
  return assertNoAddressLike(words);
}
