import type { Ticker } from './tickers';

export const LANGUAGES = ['en', 'hi'] as const;

export type Language = (typeof LANGUAGES)[number];

/** `text` uses digits and ₹ for screens. `speech` spells everything out for text-to-speech. */
export type PreviewMode = 'text' | 'speech';

/**
 * How a token amount is rounded for display. Previews round what leaves the
 * wallet `up` and what arrives `down`, so the sentence never promises more.
 */
export type TokenRounding = 'up' | 'down' | 'nearest';

export interface TokenFlow {
  readonly symbol: Ticker;
  /** Leaving: the exact amount. Arriving: the minimum amount. Fees: the amount charged. */
  readonly amount: number;
  /** What `amount` is worth in rupees, or null when no price is available. */
  readonly inr: number | null;
}

/** The balance changes a transaction simulation reported for the user's wallet. */
export interface BalanceDiff {
  readonly leaving: readonly TokenFlow[];
  readonly arriving: readonly TokenFlow[];
  readonly networkFeeInr: number;
  /** A routing fee charged in a token, such as Jupiter's on a swap. */
  readonly routingFee?: TokenFlow;
}

export function assertLanguage(lang: string): asserts lang is Language {
  if (!(LANGUAGES as readonly string[]).includes(lang)) {
    throw new RangeError(`Unsupported language "${lang}". Use one of: ${LANGUAGES.join(', ')}.`);
  }
}

export function assertMode(mode: string): asserts mode is PreviewMode {
  if (mode !== 'text' && mode !== 'speech') {
    throw new RangeError(`Unsupported mode "${mode}". Use "text" or "speech".`);
  }
}

export function assertRounding(rounding: string): asserts rounding is TokenRounding {
  if (rounding !== 'up' && rounding !== 'down' && rounding !== 'nearest') {
    throw new RangeError(`Unsupported rounding "${rounding}". Use "up", "down" or "nearest".`);
  }
}

/** Returns `value` with -0 turned into 0, or throws if it is negative, NaN or infinite. */
export function nonNegative(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a finite number of zero or more, got ${String(value)}.`);
  }
  return value === 0 ? 0 : value;
}

export function assertPositive(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a finite number above zero, got ${String(value)}.`);
  }
}
