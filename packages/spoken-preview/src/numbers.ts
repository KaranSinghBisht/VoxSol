import { ToWords as EnglishWords } from 'to-words/en-IN';
import { ToWords as HindiWords } from 'to-words/hi-IN';
import type { ConverterOptions, NumberInput } from 'to-words/types';
import type { Language } from './types';

interface NumberWords {
  convert(number: NumberInput, options?: ConverterOptions): string;
}

/** Indian numbering in both languages: lakh and crore, never million. */
const TO_WORDS: Readonly<Record<Language, NumberWords>> = {
  en: new EnglishWords(),
  hi: new HindiWords(),
};

const AND: Readonly<Record<Language, string>> = { en: 'and', hi: 'और' };

/** What may follow a whole number's words: nothing, a rupee word, or the decimal point. */
const AFTER_NUMBER: Readonly<Record<Language, string>> = {
  en: '(?= rupees?\\b| point\\b|$)',
  hi: '(?= रुपये| रुपया| दशमलव|$)',
};

/** The last word to-words uses for `n` ("thousand", "लाख"), so the fixes match its spelling. */
const lastWord = (lang: Language, n: number): string =>
  TO_WORDS[lang].convert(n, { casing: 'lower' }).split(' ').at(-1) ?? '';

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * "one lakh fifty" is heard as 1,50,000; "one lakh and fifty" is 1,00,050.
 * Finds a group word (thousand, lakh, crore) followed only by 1 to 99 at
 * the end of the number.
 */
function bareTailPattern(lang: Language): RegExp {
  const groups = [1000, 100000, 10000000].map((n) => escape(lastWord(lang, n)));
  const tails = Array.from({ length: 99 }, (_, i) =>
    escape(TO_WORDS[lang].convert(i + 1, { casing: 'lower' })),
  ).sort((a, b) => b.length - a.length);
  return new RegExp(`(${groups.join('|')}) (${tails.join('|')})${AFTER_NUMBER[lang]}`, 'gu');
}

/** to-words drops "एक" before सौ after a larger group: 1,100 comes out "एक हज़ार सौ". */
function bareHundredPattern(lang: Language): RegExp {
  const groups = [1000, 100000, 10000000].map((n) => escape(lastWord(lang, n)));
  return new RegExp(`(${groups.join('|')}) (${escape(lastWord(lang, 100))})(?= |$)`, 'gu');
}

const FIXES: Readonly<Record<Language, readonly [RegExp, string][]>> = {
  en: [[bareTailPattern('en'), `$1 ${AND.en} $2`]],
  hi: [
    [bareHundredPattern('hi'), '$1 एक $2'],
    [bareTailPattern('hi'), `$1 ${AND.hi} $2`],
  ],
};

/**
 * Number words as a listener can't mishear them. Hindi says "एक सौ" after
 * any larger group (1,100 is "एक हज़ार एक सौ", never "एक हज़ार सौ"); bare
 * "सौ" is left only where nothing comes before it. In both languages a
 * final 1 to 99 after thousand, lakh or crore takes "and" or "और": 1,00,050
 * is "one lakh and fifty", since "one lakh fifty" is heard as 1,50,000.
 */
function clarify(words: string, lang: Language): string {
  const clear = FIXES[lang].reduce(
    (text, [pattern, replacement]) => text.replace(pattern, replacement),
    words,
  );
  return lang === 'hi' ? onePaiseAnd(clear) : clear;
}

const RUPEES_AND = ' रुपये और ';

/**
 * Once the rupees hold an "और" ("एक हज़ार और एक रुपये"), the paise follow
 * without a second one: "एक हज़ार और एक रुपये पचास पैसे", the everyday way
 * of saying "X रुपये Y पैसे", rather than "... रुपये और पचास पैसे" with two.
 * The "और" that stays is the one that stops 1,001 being heard as more.
 */
function onePaiseAnd(words: string): string {
  const at = words.lastIndexOf(RUPEES_AND);
  if (at < 0 || !words.endsWith(' पैसे') || !words.slice(0, at).includes(' और ')) return words;
  return `${words.slice(0, at)} रुपये ${words.slice(at + RUPEES_AND.length)}`;
}

const CONVERTERS: Readonly<Record<Language, NumberWords>> = {
  en: { convert: (number, options) => clarify(TO_WORDS.en.convert(number, options), 'en') },
  hi: { convert: (number, options) => clarify(TO_WORDS.hi.convert(number, options), 'hi') },
};

/** Indian numbering in both languages, with the clarifications above. */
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
