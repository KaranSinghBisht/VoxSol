import type { TokenSymbol } from '@voxsol/intents';
import type { Language } from './types';

/**
 * How each supported token is spoken; screens show the key itself ("SOL").
 * The keys must match TOKEN_SYMBOLS in @voxsol/intents exactly, or this
 * fails to compile. Letters are spaced so text-to-speech reads them one by one.
 */
export const TICKERS = {
  SOL: { en: 'Sol', hi: 'सोल' },
  USDC: { en: 'U S D C', hi: 'यू एस डी सी' },
  USDT: { en: 'U S D T', hi: 'यू एस डी टी' },
} as const satisfies Record<TokenSymbol, Record<Language, string>>;

export type Ticker = keyof typeof TICKERS;

export function isTicker(symbol: string): symbol is Ticker {
  return Object.hasOwn(TICKERS, symbol);
}

export function assertTicker(symbol: string): asserts symbol is Ticker {
  if (!isTicker(symbol)) {
    throw new RangeError(`Unknown ticker. Supported: ${Object.keys(TICKERS).join(', ')}.`);
  }
}

export function spokenTicker(symbol: Ticker, lang: Language): string {
  return TICKERS[symbol][lang];
}
