import { straightenApostrophes, wordKey } from './key';

/** One piece of a command: a word, a run of digits, a currency mark or a punctuation mark. */
export interface Token {
  /** As written, after NFKC and with straight apostrophes. */
  readonly raw: string;
  /** The lookup form (see `wordKey`). */
  readonly key: string;
  /** Punctuation: a boundary between phrases, never part of a name or an amount. */
  readonly punct: boolean;
}

/** Bidirectional controls can make text read differently from how it is stored. */
const BIDI_CONTROL = /[؜‎‏‪-‮⁦-⁩]/u;
/** Zero-width joiners and other format characters, which Devanagari text often carries. */
const FORMAT = /\p{Cf}/gu;
const DEVANAGARI_DIGITS = /[०-९]/g;

/**
 * In order: the Indian "/-" after a rupee amount; ₹ and $; digit runs with
 * their separators ("1,25,000.50"), or a leading-point decimal (".5") that
 * does not follow a letter ("Rs.500" is "Rs", ".", "500"); words with their
 * combining marks, apostrophes inside ("what's"); a hyphen; anything else.
 */
const TOKEN =
  /\/-|[₹$]|\d[\d.,]*\d|\d|(?<![\p{L}\p{N}])\.\d+|[\p{L}\p{M}]+(?:'[\p{L}\p{M}]+)*|-|\S/gu;

/**
 * The only marks that may go unread: ordinary sentence punctuation, quotes,
 * brackets and the danda. Everything else (emoji, ~, <, ≈, −, %, #, +) is a
 * token the parser must account for like a word.
 */
const PUNCTUATION = /^[.,;:!?'"`()[\]{}।॥…“”‘’«»]$/u;

/** Hyphens, dashes and the minus sign read alike: a range, a negative, or a pause. */
const DASHES = /^[-‐‑‒–—−]$/u;

function keyOf(raw: string): string {
  return DASHES.test(raw) ? '-' : wordKey(raw);
}

/** True if `text` holds a bidirectional control character. */
export function hasBidiControl(text: string): boolean {
  return BIDI_CONTROL.test(text);
}

/**
 * Splits a command into tokens. Digits glued to words come apart ("500rs",
 * "1.5k", "₹500"), Devanagari digits become ASCII, and format characters
 * (zero-width joiners) are dropped. Callers refuse text with bidirectional
 * controls before this, since dropping them would change what the user saw.
 */
export function tokenize(text: string): Token[] {
  const clean = straightenApostrophes(text.replace(FORMAT, ''))
    .normalize('NFKC')
    .replace(FORMAT, '')
    .replace(DEVANAGARI_DIGITS, (digit) => String(digit.charCodeAt(0) - 0x0966));
  return Array.from(clean.matchAll(TOKEN), ([raw]) => ({
    raw,
    key: keyOf(raw),
    punct: PUNCTUATION.test(raw),
  }));
}
