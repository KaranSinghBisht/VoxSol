import { keyed, spellings } from '../text/key';
import { dec, type Dec } from './decimal';
import { DEVANAGARI_NUMBERS } from './words-devanagari';
import { LATIN_HINDI_NUMBERS } from './words-latin';

const ENGLISH_UNITS: readonly (readonly [number, readonly string[]])[] = [
  [0, ['zero']],
  [1, ['one']],
  [2, ['two']],
  [3, ['three']],
  [4, ['four']],
  [5, ['five']],
  [6, ['six']],
  [7, ['seven']],
  [8, ['eight']],
  [9, ['nine']],
  [10, ['ten']],
  [11, ['eleven']],
  [12, ['twelve']],
  [13, ['thirteen']],
  [14, ['fourteen']],
  [15, ['fifteen']],
  [16, ['sixteen']],
  [17, ['seventeen']],
  [18, ['eighteen']],
  [19, ['nineteen']],
];

/** English tens combine with a following unit: "twenty five", "twenty-five". */
const ENGLISH_TENS: readonly (readonly [number, readonly string[]])[] = [
  [20, ['twenty']],
  [30, ['thirty']],
  [40, ['forty', 'fourty']],
  [50, ['fifty']],
  [60, ['sixty']],
  [70, ['seventy']],
  [80, ['eighty']],
  [90, ['ninety']],
];

/** A word for a whole number from 0 to 99, and whether it is an English ten or unit. */
export interface NumberWord {
  readonly value: number;
  readonly english: 'tens' | 'unit' | null;
}

const englishUnit = (value: number): NumberWord => ({ value, english: value < 10 ? 'unit' : null });

export const NUMBER_WORDS: ReadonlyMap<string, NumberWord> = keyed([
  ...spellings(DEVANAGARI_NUMBERS).map(
    ([word, value]) => [word, { value, english: null }] as const,
  ),
  ...spellings(LATIN_HINDI_NUMBERS).map(
    ([word, value]) => [word, { value, english: null }] as const,
  ),
  ...spellings(ENGLISH_UNITS).map(([word, value]) => [word, englishUnit(value)] as const),
  ...spellings(ENGLISH_TENS).map(([word, value]) => [word, { value, english: 'tens' }] as const),
]);

export const HUNDRED = 100n;
export const THOUSAND = 1000n;
export const LAKH = 100000n;
export const CRORE = 10000000n;

/** सौ, हज़ार, लाख, करोड़ and their spellings. "k" is handled apart: it only follows digits. */
export const MULTIPLIERS: ReadonlyMap<string, bigint> = keyed(
  spellings([
    [HUNDRED, ['sau', 'सौ', 'hundred', 'hundreds']],
    [THOUSAND, ['hazaar', 'hazar', 'hajar', 'hajaar', 'hazzar', 'हज़ार', 'thousand', 'thousands']],
    [LAKH, ['lakh', 'lakhs', 'lac', 'lacs', 'laakh', 'लाख']],
    [CRORE, ['crore', 'crores', 'karod', 'karor', 'cr', 'करोड़']],
  ]),
);

/** Words that stand for a fraction on their own: आधा ½, डेढ़ 1½, ढाई 2½. */
export const FRACTIONS: ReadonlyMap<string, Dec> = keyed(
  spellings([
    [dec(5, 1), ['aadha', 'adha', 'aadhaa', 'aadhe', 'aadhi', 'adhi', 'आधा', 'आधे', 'आधी', 'half']],
    [dec(15, 1), ['dedh', 'derh', 'deddh', 'डेढ़']],
    [dec(25, 1), ['dhai', 'dhaai', 'dhaee', 'dhayi', 'adhai', 'adhaai', 'ढाई', 'अढ़ाई']],
  ]),
);

/**
 * Words that change the number after them. सवा adds a quarter (सवा दो is
 * 2.25, सवा सौ is 125); साढ़े adds a half and is used from three up (साढ़े
 * तीन is 3.5; 1.5 and 2.5 are डेढ़ and ढाई); पौने takes a quarter away and
 * is used from two up (पौने दो is 1.75, पौने सौ is 75).
 */
export type Prefix = 'sava' | 'saadhe' | 'paune';

export const PREFIXES: ReadonlyMap<string, Prefix> = keyed(
  spellings<Prefix>([
    ['sava', ['sava', 'sawa', 'savaa', 'sawaa', 'सवा']],
    ['saadhe', ['saadhe', 'sadhe', 'saade', 'sade', 'saadhey', 'साढ़े']],
    ['paune', ['paune', 'pone', 'pauney', 'पौने']],
  ]),
);

/** The decimal point, read aloud: "do point paanch", "शून्य दशमलव पांच". */
export const POINT_WORDS: ReadonlySet<string> = new Set(
  keyed(spellings([[true, ['point', 'दशमलव', 'दशांश', 'पॉइंट', 'dashamlav', 'dashmalav']]])).keys(),
);
