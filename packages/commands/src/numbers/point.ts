import type { Atom } from './atoms';
import { readComposite, type Composed } from './compose';
import { addDec, dec, isWhole } from './decimal';
import { composeWhole } from './range';

type Num = Extract<Atom, { kind: 'num' }>;

const FAIL: Composed = { ok: false, reason: 'not_a_number' };

/** A single digit, said as a word or typed: what may follow "point". */
const isDigit = (atom: Atom | undefined): atom is Num =>
  atom?.kind === 'num' && !atom.fractional && atom.value.scale === 0 && atom.value.units <= 9n;

/** The single digits after index `at`, read one by one: "zero five" is "05". */
function digitsAfter(atoms: readonly Atom[], at: number): string {
  let digits = '';
  for (let atom = atoms[at + 1]; isDigit(atom); atom = atoms[at + 1 + digits.length]) {
    digits += String(atom.value.units);
  }
  return digits;
}

const hasMult = (atoms: readonly Atom[]): boolean => atoms.some((atom) => atom.kind === 'mult');

/**
 * Reads a number said with a decimal point, the way speech says decimals:
 * the whole number, "point", then one digit at a time ("five hundred fifty
 * one point nine", "शून्य दशमलव शून्य पांच"). A multiplier may follow when
 * the whole part is a plain number ("do point paanch lakh" is 2.5 lakh).
 * Without a point, it composes the number as it is.
 */
export function readNumber(atoms: readonly Atom[]): Composed {
  const at = atoms.findIndex((atom) => atom.kind === 'point');
  if (at < 0) return composeWhole(atoms);
  const digits = digitsAfter(atoms, at);
  const wholeAtoms = atoms.slice(0, at);
  const rest = atoms.slice(at + 1 + digits.length);
  if (digits === '' || rest.some((atom) => atom.kind !== 'mult')) return FAIL;
  if (rest.length > 0 && hasMult(wholeAtoms)) return FAIL;
  const whole = wholeAtoms.length === 0 ? null : composeWhole(wholeAtoms);
  if (whole?.ok === false) return whole;
  if (whole !== null && (whole.fractional || !isWhole(whole.value))) return FAIL;
  const fraction = dec(BigInt(digits), digits.length);
  const value = whole === null ? fraction : addDec(whole.value, fraction);
  if (rest.length === 0) return { ok: true, value, fractional: false };
  const coefficient: Num = {
    kind: 'num',
    value,
    source: 'word',
    english: null,
    fractional: false,
    literal: false,
  };
  return readComposite([coefficient, ...rest], true);
}
