import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it } from 'vitest';
import { inrToWords, tokenAmountToWords, type Language } from '../src/index';

describe('number words a listener cannot mishear', () => {
  it.each<[number, Language, string]>([
    [100, 'hi', 'सौ रुपये'],
    [100, 'en', 'one hundred rupees'],
    [1100, 'hi', 'एक हज़ार एक सौ रुपये'],
    [1100, 'en', 'one thousand one hundred rupees'],
    [2100, 'hi', 'दो हज़ार एक सौ रुपये'],
    [10100, 'hi', 'दस हज़ार एक सौ रुपये'],
    [100100, 'hi', 'एक लाख एक सौ रुपये'],
    [10000100, 'hi', 'एक करोड़ एक सौ रुपये'],
    [1000000100, 'hi', 'सौ करोड़ एक सौ रुपये'],
    [1050, 'en', 'one thousand and fifty rupees'],
    [1050, 'hi', 'एक हज़ार और पचास रुपये'],
    [100050, 'en', 'one lakh and fifty rupees'],
    [100050, 'hi', 'एक लाख और पचास रुपये'],
    [100005, 'en', 'one lakh and five rupees'],
    [100005, 'hi', 'एक लाख और पांच रुपये'],
    [10000050, 'en', 'one crore and fifty rupees'],
    [10000099, 'hi', 'एक करोड़ और निन्यानवे रुपये'],
    [105050, 'en', 'one lakh five thousand and fifty rupees'],
    [101000, 'en', 'one lakh one thousand rupees'],
    [100150, 'en', 'one lakh one hundred fifty rupees'],
    [100150, 'hi', 'एक लाख एक सौ पचास रुपये'],
    [100000000, 'hi', 'दस करोड़ रुपये'],
    [100050.5, 'en', 'one lakh and fifty rupees and fifty paise'],
    [100050.5, 'hi', 'एक लाख और पचास रुपये पचास पैसे'],
    [1001.5, 'hi', 'एक हज़ार और एक रुपये पचास पैसे'],
    [1001.5, 'en', 'one thousand and one rupees and fifty paise'],
    [12.5, 'hi', 'बारह रुपये और पचास पैसे'],
    [1100.5, 'hi', 'एक हज़ार एक सौ रुपये और पचास पैसे'],
  ])('reads ₹%d in %s as "%s"', (value, lang, words) => {
    expect(inrToWords(value, lang)).toBe(words);
  });

  it.each<[bigint, Language, string]>([
    [1_100n, 'hi', 'एक हज़ार एक सौ यू एस डी टी'],
    [1_050n, 'en', 'one thousand and fifty U S D T'],
    [1_00_005n, 'hi', 'एक लाख और पांच यू एस डी टी'],
    [1_00_00_100n, 'hi', 'एक करोड़ एक सौ यू एस डी टी'],
  ])('reads %d USDT in %s as "%s"', (tokens, lang, words) => {
    const baseUnits = tokens * 10n ** BigInt(TOKENS.USDT.decimals);
    expect(tokenAmountToWords({ mint: TOKENS.USDT.mint, baseUnits }, lang, 'up')).toBe(words);
  });
});

/** Values around every power of ten up to 10 crore, and with zeros inside. */
function sampleValues(): number[] {
  const values = new Set<number>();
  for (let power = 1; power <= 1e8; power *= 10) {
    for (const offset of [-1, 0, 1, 5, 50, 99, 100, 101, 150, 1000, 1050]) {
      if (power + offset > 0) values.add(power + offset);
    }
    for (const lead of [1, 2, 9])
      for (const tail of [1, 50, 99, 100, 199]) values.add(lead * power + tail);
  }
  return [...values].sort((a, b) => a - b);
}

describe('around every power of ten and with zeros inside, up to 10 crore', () => {
  const values = sampleValues();

  it.each<Language>(['en', 'hi'])('says "एक सौ", never a bare सौ after a group, in %s', (lang) => {
    for (const value of values) {
      expect(inrToWords(value, lang), String(value)).not.toMatch(/(हज़ार|लाख|करोड़) सौ/u);
    }
  });

  // Hindi says paise after a single "और" (see numbers.ts); these whole values have no paise.
  it.each<[Language, string]>([
    ['en', ' and '],
    ['hi', ' और '],
  ])('puts "and" before a final 1 to 99 after a group, and only there, in %s', (lang, and) => {
    for (const value of values) {
      const tail = value % 1000;
      const needsAnd = value >= 1000 && tail >= 1 && tail <= 99;
      expect(inrToWords(value, lang).includes(and), String(value)).toBe(needsAnd);
    }
  });
});
