import type { Atom } from './atoms';
import { addDec, cmpDec, dec, isWhole, mulDec, subDec, type Dec } from './decimal';
import { CRORE, HUNDRED, LAKH, THOUSAND, type Prefix } from './lexicon';

export type ComposeFailure = 'ambiguous' | 'not_a_number';

export type Composed =
  | { readonly ok: true; readonly value: Dec; readonly fractional: boolean }
  | { readonly ok: false; readonly reason: ComposeFailure };

const fail = (reason: ComposeFailure): Composed => ({ ok: false, reason });
const ok = (value: Dec, fractional: boolean): Composed => ({ ok: true, value, fractional });

const QUARTER = dec(25, 2);
const HALF = dec(5, 1);
/** A multiplier's coefficient said in words is below 100 ("पंद्रह सौ", "99 lakh"). */
const WORD_COEFFICIENT_LIMIT = dec(100);
/** After a thousand, a hundred's coefficient is a single digit: "do hazaar paanch sau". */
const HUNDRED_AFTER_THOUSAND_LIMIT = dec(10);

const hasMult = (atoms: readonly Atom[]): boolean => atoms.some((atom) => atom.kind === 'mult');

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

function inWordRange(value: Dec, leading: boolean, limit: Dec): boolean {
  if (leading) return true;
  return isWhole(value) && cmpDec(value, dec(1)) >= 0 && cmpDec(value, limit) < 0;
}

/**
 * The coefficient before multiplier `mult`. A missing one is 1 ("sau",
 * "lakh", and "एक हज़ार सौ", which is how to-words says 1,100). Only the
 * number's first group may be a decimal or a fraction ("1.5 lakh", "ढाई
 * हज़ार") or have digits of any size ("150 lakh"). Words say 1 to 99
 * before हज़ार and लाख ("पंद्रह सौ" too when nothing comes before it), 1 to
 * 9 before सौ after a हज़ार. करोड़ takes a whole number below a crore
 * ("सौ करोड़", "ek lakh crore"), and a leading हज़ार may take hundreds
 * ("one hundred twenty five thousand").
 */
function readCoefficient(mult: bigint, left: readonly Atom[], leading: boolean): Composed {
  if (left.length === 0) return ok(dec(1), false);
  if (hasMult(left)) {
    if (mult !== CRORE && !(mult === THOUSAND && leading)) return fail('not_a_number');
    const inner = readComposite(left, leading);
    return inner.ok && cmpDec(inner.value, dec(mult)) >= 0 ? fail('not_a_number') : inner;
  }
  const simple = readSimple(left, true);
  if (!simple.ok) return simple;
  const limit =
    mult === HUNDRED && !leading ? HUNDRED_AFTER_THOUSAND_LIMIT : WORD_COEFFICIENT_LIMIT;
  return inWordRange(simple.value, leading, limit) ? simple : fail('not_a_number');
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
 * ambiguous: said that way it usually means 2,50,000, though it reads 2,00,050.
 */
function readRest(mult: bigint, right: readonly Atom[], base: Dec): Composed {
  const rest = readComposite(right, false);
  if (!rest.ok) return rest;
  if (rest.fractional || !isWhole(rest.value) || cmpDec(rest.value, dec(mult)) >= 0) {
    return fail('not_a_number');
  }
  if (mult >= LAKH && !hasMult(right) && cmpDec(rest.value, dec(100)) < 0) return fail('ambiguous');
  return ok(addDec(base, rest.value), false);
}

/**
 * Composes atoms into one number, splitting at the highest multiplier:
 * what comes before it is its coefficient, what follows is a smaller number.
 * `leading` is true for the start of the whole amount.
 */
export function readComposite(atoms: readonly Atom[], leading: boolean): Composed {
  if (atoms.length === 0) return fail('not_a_number');
  const mult = highestMult(atoms);
  if (mult === null) return readSimple(atoms, false);
  const at = atoms.findIndex((atom) => atom.kind === 'mult' && atom.value === mult);
  if (atoms.findLastIndex((atom) => atom.kind === 'mult' && atom.value === mult) !== at) {
    return fail('not_a_number');
  }
  const right = atoms.slice(at + 1);
  const coefficient = readCoefficient(mult, atoms.slice(0, at), leading);
  if (!coefficient.ok) return coefficient;
  const base = mulDec(coefficient.value, dec(mult));
  if (right.length === 0) return ok(base, coefficient.fractional);
  if (coefficient.fractional || !isWhole(coefficient.value)) return fail('not_a_number');
  return readRest(mult, right, base);
}
