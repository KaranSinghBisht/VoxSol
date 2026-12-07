import type { Atom } from './atoms';
import { addDec, cmpDec, dec, isWhole, mulDec, subDec, type Dec } from './decimal';
import { CRORE, HUNDRED, LAKH, THOUSAND, type Prefix } from './lexicon';

export type ComposeFailure = 'ambiguous' | 'not_a_number';

export type Composed =
  | { readonly ok: true; readonly value: Dec; readonly fractional: boolean }
  | { readonly ok: false; readonly reason: ComposeFailure };

type Mult = Extract<Atom, { kind: 'mult' }>;

const fail = (reason: ComposeFailure): Composed => ({ ok: false, reason });
const ok = (value: Dec, fractional: boolean): Composed => ({ ok: true, value, fractional });

const QUARTER = dec(25, 2);
const HALF = dec(5, 1);

const hasMult = (atoms: readonly Atom[]): boolean => atoms.some((atom) => atom.kind === 'mult');

/** `from <= value < below`. */
const within = (value: Dec, from: bigint, below: bigint): boolean =>
  cmpDec(value, dec(from)) >= 0 && cmpDec(value, dec(below)) < 0;

/** सवा N is N + ¼ (N ≥ 1); साढ़े N is N + ½ (N ≥ 3); पौने N is N − ¼ (N ≥ 2). */
function applyPrefix(prefix: Prefix, n: Dec): Composed {
  if (!isWhole(n)) return fail('not_a_number');
  if (prefix === 'sava' && cmpDec(n, dec(1)) >= 0) return ok(addDec(n, QUARTER), true);
  if (prefix === 'saadhe' && cmpDec(n, dec(3)) >= 0) return ok(addDec(n, HALF), true);
  if (prefix === 'paune' && cmpDec(n, dec(2)) >= 0) return ok(subDec(n, QUARTER), true);
  return fail('not_a_number');
}

/**
 * A prefix with no number after it: सवा alone is 1¼ ("सवा किलो", "सवा सौ"),
 * पौने only before a multiplier (पौने सौ is 75). साढ़े always needs a number.
 */
function barePrefix(prefix: Prefix, beforeMult: boolean): Composed {
  if (prefix === 'sava') return ok(dec(125, 2), true);
  if (prefix === 'paune' && beforeMult) return ok(dec(75, 2), true);
  return fail('not_a_number');
}

/** A number with no multiplier inside: "pachas", "1.5", "डेढ़", "सवा दो", "saade teen". */
function readSimple(atoms: readonly Atom[], beforeMult: boolean): Composed {
  const [first, second] = atoms;
  if (first?.kind === 'num' && atoms.length === 1) return ok(first.value, first.fractional);
  if (first?.kind !== 'prefix' || atoms.length > 2) return fail('not_a_number');
  if (second === undefined) return barePrefix(first.prefix, beforeMult);
  if (second.kind !== 'num' || second.fractional) return fail('not_a_number');
  return applyPrefix(first.prefix, second.value);
}

/**
 * Before सौ: up to 99 ("पंद्रह सौ", "pachees sau", "25 hundred", "डेढ़ सौ"),
 * except a round ten from 20 ("pachas sau", "bees sau"), which usually means
 * "50 or 100", not 5,000: ambiguous. 100 or more is not a number. After a
 * हज़ार, a single digit ("do hazaar paanch sau").
 */
function hundredCoefficient(value: Dec, leading: boolean): Composed {
  if (!leading) return within(value, 1n, 10n) ? ok(value, false) : fail('not_a_number');
  if (!within(value, 0n, 100n)) return fail('not_a_number');
  const roundTen = isWhole(value) && cmpDec(value, dec(20)) >= 0 && value.units % 10n === 0n;
  return roundTen && value.scale === 0 ? fail('ambiguous') : ok(value, false);
}

/**
 * A coefficient with no multiplier inside, for `mult`. Before हज़ार and
 * लाख it is below 100 (below 1,000 before "k", as in "500k"); before करोड़,
 * below a crore. After the first group it is a whole number from 1.
 */
function simpleCoefficient(mult: Mult, value: Dec, leading: boolean): Composed {
  if (!leading && !isWhole(value)) return fail('not_a_number');
  if (mult.value === HUNDRED) return hundredCoefficient(value, leading);
  const below =
    mult.value === CRORE ? CRORE : mult.digitsOnly && mult.value === THOUSAND ? 1000n : 100n;
  return within(value, leading ? 0n : 1n, below) ? ok(value, false) : fail('not_a_number');
}

/**
 * The coefficient before multiplier `mult`. A missing one is 1, but only at
 * the start ("sau", "lakh rupaye"): "lakh hazaar" and "एक हज़ार सौ" are
 * refused. Only the first group may be a decimal or a fraction ("1.5 lakh",
 * "ढाई हज़ार"). करोड़ takes any whole number below a crore ("सौ करोड़",
 * "ek lakh crore"), and a leading हज़ार may take hundreds ("one hundred
 * twenty five thousand").
 */
function readCoefficient(mult: Mult, left: readonly Atom[], leading: boolean): Composed {
  if (left.length === 0) return leading ? ok(dec(1), false) : fail('not_a_number');
  if (hasMult(left)) {
    if (mult.value !== CRORE && !(mult.value === THOUSAND && leading)) return fail('not_a_number');
    const inner = readComposite(left, leading, true);
    return inner.ok && cmpDec(inner.value, dec(mult.value)) >= 0 ? fail('not_a_number') : inner;
  }
  const simple = readSimple(left, true);
  if (!simple.ok) return simple;
  const checked = simpleCoefficient(mult, simple.value, leading);
  return checked.ok ? simple : checked;
}

/** The highest multiplier in `atoms`, if any. */
export function highestMult(atoms: readonly Atom[]): bigint | null {
  let highest: bigint | null = null;
  for (const atom of atoms) {
    if (atom.kind === 'mult' && (highest === null || atom.value > highest)) highest = atom.value;
  }
  return highest;
}

/**
 * Reads what follows a multiplier's group: a whole number below the
 * multiplier. A bare 1 to 99 right after लाख or करोड़ ("2 lakh 50") is
 * ambiguous: said that way it often means 2,50,000, though it reads
 * 2,00,050. Said with "and" or "aur" ("2 lakh aur 50") it is literal, and
 * so is one inside a crore's coefficient ("six thousand eleven crore").
 * After हज़ार it is read as said: "do hazaar pachas" is 2,050.
 */
function readRest(mult: bigint, right: readonly Atom[], base: Dec, inner: boolean): Composed {
  const rest = readComposite(right, false, inner);
  if (!rest.ok) return rest;
  if (rest.fractional || !isWhole(rest.value) || cmpDec(rest.value, dec(mult)) >= 0) {
    return fail('not_a_number');
  }
  const [only] = right;
  const literal = inner || (right.length === 1 && only?.kind === 'num' && only.literal);
  const bare = mult >= LAKH && !hasMult(right) && cmpDec(rest.value, dec(100)) < 0;
  return bare && !literal ? fail('ambiguous') : ok(addDec(base, rest.value), false);
}

/**
 * Composes atoms into one number, splitting at the highest multiplier:
 * what comes before it is its coefficient, what follows is a smaller number.
 * `leading` is true for the start of the whole amount, `inner` inside a
 * crore's or thousand's coefficient.
 */
export function readComposite(atoms: readonly Atom[], leading: boolean, inner = false): Composed {
  if (atoms.length === 0) return fail('not_a_number');
  const value = highestMult(atoms);
  if (value === null) return readSimple(atoms, false);
  const at = atoms.findIndex((atom) => atom.kind === 'mult' && atom.value === value);
  const mult = atoms[at];
  const last = atoms.findLastIndex((atom) => atom.kind === 'mult' && atom.value === value);
  if (mult?.kind !== 'mult' || last !== at) return fail('not_a_number');
  const right = atoms.slice(at + 1);
  const coefficient = readCoefficient(mult, atoms.slice(0, at), leading);
  if (!coefficient.ok) return coefficient;
  const base = mulDec(coefficient.value, dec(value));
  if (right.length === 0) return ok(base, coefficient.fractional);
  if (coefficient.fractional || !isWhole(coefficient.value)) return fail('not_a_number');
  return readRest(value, right, base, inner);
}
