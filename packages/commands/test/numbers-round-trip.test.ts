import {
  TOKENS,
  TOKEN_SYMBOLS,
  U64_MAX,
  baseUnitsToDecimal,
  type TokenSymbol,
} from '@voxsol/intents';
import { TICKERS, inrToWords, tokenAmountToWords, type Language } from '@voxsol/spoken-preview';
import { describe, expect, it } from 'vitest';
import { readAmount, readRupeeWords } from '../src/numbers';

/** A small seeded generator (mulberry32), so every run checks the same values. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LANGS: readonly Language[] = ['en', 'hi'];

/** Whole rupees from 1 to about 10^12, spread across every order of magnitude, plus paise. */
function rupeeValues(count: number): bigint[] {
  const random = seeded(7);
  const paise: bigint[] = [];
  for (let i = 0; i < count; i += 1) {
    const digits = 1 + Math.floor(random() * 12);
    const rupees = BigInt(Math.floor(random() * 10 ** digits)) + 1n;
    const fraction = random() < 0.3 ? BigInt(Math.floor(random() * 100)) : 0n;
    paise.push(rupees * 100n + fraction);
  }
  return paise;
}

/**
 * Whole rupees made mostly of zeros, where the mishearings live: each of
 * up to 12 digits is zero four times in five ("1,00,050", "10,00,100",
 * "2,00,00,005").
 */
function zeroHeavyRupees(count: number): bigint[] {
  const random = seeded(11);
  const values = new Set<bigint>();
  while (values.size < count) {
    const digits = 2 + Math.floor(random() * 11);
    let text = String(1 + Math.floor(random() * 9));
    for (let i = 1; i < digits; i += 1)
      text += random() < 0.8 ? '0' : String(Math.floor(random() * 10));
    values.add(BigInt(text));
  }
  return [...values];
}

/** Token amounts speech says exactly: up to 4 significant digits below 1,000, whole tokens above. */
function spokenExactly(random: () => number, decimals: number): bigint {
  const one = 10n ** BigInt(decimals);
  if (random() < 0.4) {
    // Whole tokens from 1,000 up, below the u64 limit (about 1.8 * 10^10 SOL).
    const tokens = BigInt(Math.floor(random() * 10 ** (3 + random() * 9)));
    return (1000n + (tokens % (U64_MAX / one - 1000n))) * one;
  }
  const significant = BigInt(1 + Math.floor(random() * 9999));
  const shift = Math.floor(random() * (decimals - 1));
  const baseUnits = significant * 10n ** BigInt(decimals - 1 - shift);
  return baseUnits >= 1000n * one ? baseUnits / 10n : baseUnits;
}

describe('round trip: rupees spoken by @voxsol/spoken-preview are read back exactly', () => {
  it.each(LANGS)('in %s, for 400 values from paise to lakh crore', (lang) => {
    for (const paise of rupeeValues(400)) {
      const value = baseUnitsToDecimal(paise, 2);
      const words = inrToWords(Number(value), lang);
      expect(readRupeeWords(words), `${value}: ${words}`).toEqual({ ok: true, value });
    }
  });

  it.each(LANGS)('in %s, for 400 values made mostly of zeros', (lang) => {
    for (const rupees of zeroHeavyRupees(400)) {
      const words = inrToWords(Number(rupees), lang);
      expect(readRupeeWords(words), words).toEqual({ ok: true, value: String(rupees) });
    }
  });
});

describe('round trip: token amounts spoken by @voxsol/spoken-preview are read back exactly', () => {
  const cases = TOKEN_SYMBOLS.flatMap((symbol) => LANGS.map((lang) => [symbol, lang] as const));

  it.each(cases)('%s in %s, for 300 amounts', (symbol: TokenSymbol, lang: Language) => {
    const random = seeded(symbol.length * 31 + lang.length);
    const { mint, decimals } = TOKENS[symbol];
    const ticker = ` ${TICKERS[symbol][lang]}`;
    for (let i = 0; i < 300; i += 1) {
      const baseUnits = spokenExactly(random, decimals);
      const value = baseUnitsToDecimal(baseUnits, decimals);
      const spoken = tokenAmountToWords({ mint, baseUnits }, lang, 'up');
      expect(spoken.endsWith(ticker), spoken).toBe(true);
      const words = spoken.slice(0, -ticker.length);
      expect(readAmount(words), `${value}: ${words}`).toEqual({ ok: true, value });
    }
  });

  it.each(LANGS)('every whole number from 1 to 1,100 in %s', (lang) => {
    const { mint, decimals } = TOKENS.USDT;
    for (let n = 1n; n <= 1100n; n += 1n) {
      const spoken = tokenAmountToWords(
        { mint, baseUnits: n * 10n ** BigInt(decimals) },
        lang,
        'up',
      );
      const words = spoken.slice(0, -` ${TICKERS.USDT[lang]}`.length);
      expect(readAmount(words), words).toEqual({ ok: true, value: String(n) });
    }
  });

  it('refuses the rounded figures, whose words carry "at most"', () => {
    const spoken = tokenAmountToWords(
      { mint: TOKENS.SOL.mint, baseUnits: 1_000_010_000_000n },
      'en',
      'up',
    );
    expect(spoken).toBe('at most one thousand and one Sol');
    expect(readAmount(spoken.slice(0, -' Sol'.length)).ok).toBe(false);
  });
});

/**
 * Written by hand, not derived from the rule they test: what spoken-preview
 * says for amounts people mishear, and what the normalizer reads, with and
 * without the "and" spoken-preview now puts in.
 */
describe('round trip: a hand-labelled table', () => {
  it.each<[number, Language, string, string]>([
    [100050, 'en', 'one lakh and fifty rupees', '100050'],
    [100050, 'hi', 'एक लाख और पचास रुपये', '100050'],
    [100005, 'en', 'one lakh and five rupees', '100005'],
    [10000005, 'hi', 'एक करोड़ और पांच रुपये', '10000005'],
    [1050, 'en', 'one thousand and fifty rupees', '1050'],
    [1001.5, 'hi', 'एक हज़ार और एक रुपये पचास पैसे', '1001.5'],
    [1100, 'hi', 'एक हज़ार एक सौ रुपये', '1100'],
    [100100, 'hi', 'एक लाख एक सौ रुपये', '100100'],
    [10000100, 'hi', 'एक करोड़ एक सौ रुपये', '10000100'],
    [1000000100, 'hi', 'सौ करोड़ एक सौ रुपये', '1000000100'],
    [250000, 'en', 'two lakh fifty thousand rupees', '250000'],
    [12345678.9, 'hi', 'एक करोड़ तेईस लाख पैंतालीस हज़ार छह सौ अठहत्तर रुपये और नब्बे पैसे', '12345678.9'],
  ])('₹%d in %s: "%s"', (value, lang, words, read) => {
    expect(inrToWords(value, lang)).toBe(words);
    expect(readRupeeWords(words)).toEqual({ ok: true, value: read });
  });

  it.each([
    ['one lakh fifty rupees', 'ambiguous'],
    ['एक लाख पचास रुपये', 'ambiguous'],
    ['one crore five rupees', 'ambiguous'],
    ['एक हज़ार सौ रुपये', 'not_a_number'],
    ['एक लाख सौ रुपये', 'not_a_number'],
  ])('refuses the bare old form "%s" as %s', (words, reason) => {
    expect(readRupeeWords(words)).toEqual({ ok: false, reason });
  });
});
