import { dec, type Dec } from './decimal';
import { readDigits } from './digits';
import {
  FRACTIONS,
  LAKH,
  MULTIPLIERS,
  NUMBER_WORDS,
  POINT_WORDS,
  PREFIXES,
  THOUSAND,
  type Prefix,
} from './lexicon';

/** "5k", "1.5L": a thousand and a lakh, written after digits. */
const DIGITS_ONLY_MULTIPLIERS: ReadonlyMap<string, bigint> = new Map([
  ['k', THOUSAND],
  ['l', LAKH],
]);

/** "one hundred and fifty", "ek lakh aur pachas": joins a multiplier to the number after it. */
const AND_WORDS: ReadonlySet<string> = new Set(['and', 'aur', 'और']);

/**
 * One word or digit run of an amount. A `num` is a number on its own: a
 * word from 0 to 99, a run of digits, a fraction word, or an English
 * "one and a half". `fractional` marks the fraction words and their sums:
 * they may lead a number but nothing may follow their group.
 */
export type Atom =
  | {
      readonly kind: 'num';
      readonly value: Dec;
      readonly source: 'word' | 'digits';
      readonly english: 'tens' | 'unit' | null;
      readonly fractional: boolean;
      /** Said after "and" or "aur" ("one lakh and fifty"): meant as written, never short for more. */
      readonly literal: boolean;
    }
  /** `digitsOnly`: "k" and "L" (5k, 1.5L) only ever follow digits. */
  | { readonly kind: 'mult'; readonly value: bigint; readonly digitsOnly: boolean }
  | { readonly kind: 'prefix'; readonly prefix: Prefix }
  | { readonly kind: 'point' }
  | { readonly kind: 'dash' }
  | { readonly kind: 'and' }
  | { readonly kind: 'a' };

export type AtomFailure = 'ambiguous' | 'not_a_number';

export type AtomsReading =
  | { readonly ok: true; readonly atoms: readonly Atom[] }
  | { readonly ok: false; readonly reason: AtomFailure };

const DIGITS = /^[\d.,]+$/;

type OneAtom = Atom | AtomFailure;

function wordAtom(key: string): OneAtom {
  const word = NUMBER_WORDS.get(key);
  if (word !== undefined) {
    return {
      kind: 'num',
      value: dec(word.value),
      source: 'word',
      english: word.english,
      fractional: false,
      literal: false,
    };
  }
  const fraction = FRACTIONS.get(key);
  if (fraction !== undefined) {
    return {
      kind: 'num',
      value: fraction,
      source: 'word',
      english: null,
      fractional: true,
      literal: false,
    };
  }
  return otherAtom(key);
}

function otherAtom(key: string): OneAtom {
  const multiplier = MULTIPLIERS.get(key);
  if (multiplier !== undefined) return { kind: 'mult', value: multiplier, digitsOnly: false };
  const prefix = PREFIXES.get(key);
  if (prefix !== undefined) return { kind: 'prefix', prefix };
  if (POINT_WORDS.has(key)) return { kind: 'point' };
  const digitsOnly = DIGITS_ONLY_MULTIPLIERS.get(key);
  if (digitsOnly !== undefined) return { kind: 'mult', value: digitsOnly, digitsOnly: true };
  if (key === '-') return { kind: 'dash' };
  if (AND_WORDS.has(key)) return { kind: 'and' };
  if (key === 'a') return { kind: 'a' };
  return 'not_a_number';
}

function digitsAtom(key: string): OneAtom {
  const reading = readDigits(key);
  if (!reading.ok) return reading.reason;
  return {
    kind: 'num',
    value: reading.value,
    source: 'digits',
    english: null,
    fractional: false,
    literal: false,
  };
}

/**
 * Maps each word of an amount (already in `wordKey` form) to an atom, or
 * says why it can't: a word it does not know is `not_a_number`, digits with
 * two readings are `ambiguous`.
 */
export function toAtoms(keys: readonly string[]): AtomsReading {
  const atoms: Atom[] = [];
  for (const key of keys) {
    const atom = DIGITS.test(key) ? digitsAtom(key) : wordAtom(key);
    if (typeof atom === 'string') return { ok: false, reason: atom };
    atoms.push(atom);
  }
  return { ok: true, atoms };
}

/**
 * The part a word can play in an amount, or null if none. A run of digits
 * is a `num` even when its grouping is ambiguous: the amount reader refuses
 * it later, so it is never mistaken for a word.
 */
export function amountRole(key: string): Atom['kind'] | null {
  if (DIGITS.test(key)) return /\d/.test(key) ? 'num' : null;
  const atom = wordAtom(key);
  return typeof atom === 'string' ? null : atom.kind;
}
