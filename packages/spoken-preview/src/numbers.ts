import { ToWords as EnglishWords } from 'to-words/en-IN';
import { ToWords as HindiWords } from 'to-words/hi-IN';
import type { ConverterOptions, NumberInput } from 'to-words/types';
import type { Language } from './types';

interface NumberWords {
  convert(number: NumberInput, options?: ConverterOptions): string;
}

/** Indian numbering in both languages: lakh and crore, never million. */
const CONVERTERS: Readonly<Record<Language, NumberWords>> = {
  en: new EnglishWords(),
  hi: new HindiWords(),
};

export function wordsConverter(lang: Language): NumberWords {
  return CONVERTERS[lang];
}

const DIGIT_WORDS: Readonly<Record<Language, readonly string[]>> = {
  en: ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'],
  // The same spellings to-words uses for whole numbers.
  hi: ['शून्य', 'एक', 'दो', 'तीन', 'चार', 'पांच', 'छह', 'सात', 'आठ', 'नौ'],
};

const POINT: Readonly<Record<Language, string>> = { en: 'point', hi: 'दशमलव' };

const PAISE = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, useGrouping: false });

/** Rounds a rupee estimate to whole paise (two decimals), half away from zero. */
export function roundToPaise(value: number): number {
  const rounded = Number(PAISE.format(value));
  // Collapses -0 to 0 so it never prints as "-₹0".
  return rounded === 0 ? 0 : rounded;
}

function digitWord(digit: string, lang: Language): string {
  const word = /^\d$/.test(digit) ? DIGIT_WORDS[lang][Number(digit)] : undefined;
  if (word === undefined) {
    throw new RangeError(`Expected a single digit, got "${digit}".`);
  }
  return word;
}

/**
 * Reads plain digits such as "41.2" aloud: the whole part as a number, the
 * decimals one digit at a time. "forty one point two", "इकतालीस दशमलव दो".
 * Whole parts past the 19 digits to-words verifies, which only a token with
 * few decimals can reach, are read by stacking crore.
 */
export function digitsToWords(plain: string, lang: Language): string {
  const [whole = '', fraction = ''] = plain.split('.');
  const wholeWords = wordsConverter(lang).convert(whole, { casing: 'lower', rangeMode: 'compose' });
  if (fraction === '') return wholeWords;
  const fractionWords = Array.from(fraction, (digit) => digitWord(digit, lang));
  return `${wholeWords} ${POINT[lang]} ${fractionWords.join(' ')}`;
}
