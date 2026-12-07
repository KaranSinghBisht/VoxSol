import { describe, expect, it } from 'vitest';
import { readAmount, readRupeeWords, type AmountFailure } from '../src/numbers';
import {
  FRACTIONS,
  MULTIPLIERS,
  NUMBER_WORDS,
  POINT_WORDS,
  PREFIXES,
} from '../src/numbers/lexicon';

describe('readAmount: digits', () => {
  it.each([
    ['500', '500'],
    ['0.5', '0.5'],
    ['.5', '0.5'],
    ['007', '7'],
    ['1.500', '1.5'],
    ['1,25,000', '125000'],
    ['12,34,56,789', '123456789'],
    ['125,000', '125000'],
    ['1,234,567.25', '1234567.25'],
    ['1,000', '1000'],
    ['१,२५,०००', '125000'],
    ['5k', '5000'],
    ['10K', '10000'],
    ['1.5k', '1500'],
    ['2.5 k', '2500'],
  ])('reads %s as %s', (phrase, value) => {
    expect(readAmount(phrase)).toEqual({ ok: true, value });
  });

  it.each<[string, AmountFailure]>([
    ['1,5', 'ambiguous'],
    ['12,5', 'ambiguous'],
    ['1,0000', 'ambiguous'],
    ['1,00', 'ambiguous'],
    ['1.000.000', 'ambiguous'],
    ['1.234,56', 'ambiguous'],
    ['0', 'zero'],
    ['0.000', 'zero'],
    ['123456789012345678901', 'out_of_range'],
    ['0.0000000000000000001', 'out_of_range'],
    ['', 'not_a_number'],
    ['k', 'not_a_number'],
    ['paanch k', 'not_a_number'],
  ])('refuses %s as %s', (phrase, reason) => {
    expect(readAmount(phrase)).toEqual({ ok: false, reason });
  });
});

describe('readAmount: Hindi and Hinglish words', () => {
  it.each([
    ['pachas', '50'],
    ['पचास', '50'],
    ['do sau pachas', '250'],
    ['दो सौ पचास', '250'],
    ['sau', '100'],
    ['ek sau ek', '101'],
    ['pandrah sau', '1500'],
    ['बारह सौ', '1200'],
    ['hazaar', '1000'],
    ['do hazaar paanch sau', '2500'],
    ['ek hazaar aur pachaas', '1050'],
    ['ek hazaar pachaas', '1050'],
    ['do hazaar pachas', '2050'],
    ['one thousand five', '1005'],
    ['pachees sau', '2500'],
    ['25 hundred', '2500'],
    ['twenty five hundred', '2500'],
    ['निन्यानवे सौ', '9900'],
    ['do hazaar ek sau', '2100'],
    ['एक हज़ार एक सौ', '1100'],
    ['ek lakh aur pachas', '100050'],
    ['एक लाख और पचास', '100050'],
    ['one lakh and five', '100005'],
    ['1.5L', '150000'],
    ['2 L', '200000'],
    ['99 lakh', '9900000'],
    ['500k', '500000'],
    ['1500 crore', '15000000000'],
    ['ek lakh pachchis hazaar', '125000'],
    ['2 lakh 50 hazaar', '250000'],
    ['1 crore 20 lakh', '12000000'],
    ['सौ करोड़', '1000000000'],
    ['ek lakh crore', '1000000000000'],
    ['पाँच', '5'],
    ['हजार', '1000'],
    ['तैंतीस', '33'],
  ])('reads %s as %s', (phrase, value) => {
    expect(readAmount(phrase)).toEqual({ ok: true, value });
  });
});

describe('readAmount: fraction words', () => {
  it.each([
    ['aadha', '0.5'],
    ['आधा', '0.5'],
    ['डेढ़', '1.5'],
    ['डेढ़ सौ', '150'],
    ['dedh hazaar', '1500'],
    ['डेढ़ लाख', '150000'],
    ['dhai', '2.5'],
    ['ढाई हज़ार', '2500'],
    ['dhai lakh', '250000'],
    ['सवा', '1.25'],
    ['सवा सौ', '125'],
    ['सवा दो', '2.25'],
    ['sava do sau', '225'],
    ['सवा लाख', '125000'],
    ['saade teen', '3.5'],
    ['साढ़े तीन सौ', '350'],
    ['saadhe chaar hazaar', '4500'],
    ['साढ़े 3 लाख', '350000'],
    ['paune do', '1.75'],
    ['पौने दो सौ', '175'],
    ['paune sau', '75'],
    ['पौने दो लाख', '175000'],
    ['aadha lakh', '50000'],
  ])('reads %s as %s', (phrase, value) => {
    expect(readAmount(phrase)).toEqual({ ok: true, value });
  });

  it.each([
    'saadhe',
    'saadhe do',
    'saadhe sau',
    'paune',
    'paune ek',
    'sava 1.5',
    'dedh lakh pachaas hazaar',
    '1.5 lakh 20 hazaar',
    'do hazaar dedh sau',
    'sava dedh',
  ])('refuses %s', (phrase) => {
    expect(readAmount(phrase)).toEqual({ ok: false, reason: 'not_a_number' });
  });
});

describe('readAmount: English', () => {
  it.each([
    ['five', '5'],
    ['twenty five', '25'],
    ['twenty-five', '25'],
    ['two hundred fifty', '250'],
    ['one hundred and fifty', '150'],
    ['a hundred', '100'],
    ['twelve hundred', '1200'],
    ['one thousand and five', '1005'],
    ['one lakh twenty five thousand', '125000'],
    ['one hundred twenty five thousand', '125000'],
    ['one and a half', '1.5'],
    ['two and a half lakh', '250000'],
    ['half', '0.5'],
    ['half a', '0.5'],
    ['zero point five', '0.5'],
    ['zero point zero five', '0.05'],
    ['point five', '0.5'],
    ['do point paanch', '2.5'],
    ['शून्य दशमलव पांच', '0.5'],
    ['2 point 5', '2.5'],
    ['five hundred fifty one point nine', '551.9'],
    ['two point five lakh', '250000'],
    ['ek lakh point paanch', '100000.5'],
  ])('reads %s as %s', (phrase, value) => {
    expect(readAmount(phrase)).toEqual({ ok: true, value });
  });

  it.each([
    'a',
    'and',
    'five and',
    'twenty fifty',
    'point',
    'one point twenty five',
    'one million',
    'five hundred thousand lakh',
    'one point five point two',
    'ek lakh point paanch crore',
    'dedh point paanch',
  ])('refuses %s', (phrase) => {
    expect(readAmount(phrase).ok).toBe(false);
  });
});

describe('readAmount: refuses rather than guesses', () => {
  it.each([
    'do teen',
    'do-teen',
    'दो-तीन',
    'das bees',
    'das-bees hazaar',
    'ek do',
    '5-10',
    '5 10',
    'sau do sau',
    '2 lakh 50',
    'ek lakh pachaas',
    'one crore twenty',
    'ek crore do lakh pachaas',
    'pachas sau',
    'bees sau',
    'ninety hundred',
    '50 sau',
  ])('%s is ambiguous', (phrase) => {
    expect(readAmount(phrase)).toEqual({ ok: false, reason: 'ambiguous' });
  });

  it.each([
    'teen do',
    'sau sau',
    'lakh lakh',
    'do hazaar pandrah sau',
    'ek crore ek crore',
    'paanch rupaye',
    'bhejo',
    'do sau ka',
    'sola',
    'tera',
    'do hazaar sau',
    'एक हज़ार सौ',
    'lakh hazaar',
    'crore lakh',
    'ek lakh sau',
    '500 sau',
    '5000 hazaar',
    '150 hazaar',
    '100 lakh',
    '1000k',
    'paanch L',
    'ek aur do',
  ])('%s is not a number', (phrase) => {
    expect(readAmount(phrase)).toEqual({ ok: false, reason: 'not_a_number' });
  });
});

describe('readAmount: bounded work', () => {
  it('refuses a phrase longer than any amount, without reading it', () => {
    expect(readAmount('ek '.repeat(70))).toEqual({ ok: false, reason: 'not_a_number' });
    expect(readAmount('do '.repeat(31).trim())).toEqual({ ok: false, reason: 'not_a_number' });
  });
});

describe('readRupeeWords', () => {
  it.each([
    ['one lakh twenty five thousand rupees', '125000'],
    ['एक रुपया', '1'],
    ['fifty paise', '0.5'],
    ['पचास पैसे', '0.5'],
    ['twelve rupees and fifty paise', '12.5'],
    ['बारह रुपये और पांच पैसे', '12.05'],
    ['one lakh and fifty rupees and fifty paise', '100050.5'],
    ['एक लाख और पचास रुपये और पचास पैसे', '100050.5'],
    ['एक लाख और पचास रुपये पचास पैसे', '100050.5'],
    ['दस रुपये पचास पैसे', '10.5'],
  ])('reads %s as %s', (phrase, value) => {
    expect(readRupeeWords(phrase)).toEqual({ ok: true, value });
  });

  it.each(['rupees', 'one rupee fifty', 'one hundred paise', 'one rupee and', 'zero rupees'])(
    'refuses %s',
    (phrase) => {
      expect(readRupeeWords(phrase).ok).toBe(false);
    },
  );
});

describe('the number lexicon', () => {
  it('gives each word one meaning across all its tables', () => {
    const tables = [NUMBER_WORDS, MULTIPLIERS, FRACTIONS, PREFIXES, POINT_WORDS];
    const seen = new Map<string, number>();
    for (const [index, table] of tables.entries()) {
      for (const key of table.keys()) {
        expect(seen.get(key), key).toBeUndefined();
        seen.set(key, index);
      }
    }
  });

  it('knows every Hindi number from 0 to 99 in both scripts', () => {
    const values = [...NUMBER_WORDS.values()].map((word) => word.value);
    for (let n = 0; n < 100; n += 1)
      expect(values.filter((v) => v === n).length).toBeGreaterThan(1);
  });
});
