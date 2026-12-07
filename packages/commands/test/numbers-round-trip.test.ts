import {
  TOKENS,
  TOKEN_SYMBOLS,
  U64_MAX,
  baseUnitsToDecimal,
  type TokenSymbol,
} from '@voxsol/intents';
import { TICKERS, inrToWords, tokenAmountToWords, type Language } from '@voxsol/spoken-preview';
import { describe, expect, it } from 'vitest';
import { readAmount, readRupeeWords, type AmountReading } from '../src/numbers';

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

/**
 * The normalizer's one refusal on well-formed speech: a bare 1 to 99 right
 * after lakh or crore ("one lakh fifty" for 1,00,050) reads as 1,50,000 to
 * many listeners, so it is ambiguous by design.
 */
function droppedUnitAfterLakh(whole: bigint): boolean {
  const belowLakh = whole % 100_000n;
  return whole >= 100_000n && belowLakh > 0n && belowLakh < 100n;
}

function expectedReading(value: string): AmountReading {
  const whole = BigInt(value.split('.')[0] ?? '0');
  return droppedUnitAfterLakh(whole) ? { ok: false, reason: 'ambiguous' } : { ok: true, value };
}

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
      expect(readRupeeWords(words), `${value}: ${words}`).toEqual(expectedReading(value));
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
      expect(readAmount(words), `${value}: ${words}`).toEqual(expectedReading(value));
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
    expect(spoken).toBe('at most one thousand one Sol');
    expect(readAmount(spoken.slice(0, -' Sol'.length)).ok).toBe(false);
  });
});

describe('round trip: where the normalizer refuses on purpose', () => {
  it.each<[number, Language, string]>([
    [100050, 'en', 'one lakh fifty rupees'],
    [100050, 'hi', 'एक लाख पचास रुपये'],
    [10000005, 'en', 'one crore five rupees'],
  ])('%d in %s is said "%s", which many hear as more: ambiguous', (value, lang, words) => {
    expect(inrToWords(value, lang)).toBe(words);
    expect(readRupeeWords(words)).toEqual({ ok: false, reason: 'ambiguous' });
  });

  it('reads 1,100 the way to-words says it in Hindi, "एक हज़ार सौ"', () => {
    expect(inrToWords(1100, 'hi')).toBe('एक हज़ार सौ रुपये');
    expect(readRupeeWords('एक हज़ार सौ रुपये')).toEqual({ ok: true, value: '1100' });
  });
});
