import type { Atom, AtomsReading } from './atoms';
import { addDec, cmpDec, dec, isWhole, ONE, type Dec } from './decimal';

type Num = Extract<Atom, { kind: 'num' }>;

const FAIL: AtomsReading = { ok: false, reason: 'not_a_number' };
const HALF = dec(5, 1);

const isNum = (atom: Atom | undefined): atom is Num => atom?.kind === 'num';

const wholeNum = (atom: Atom | undefined): atom is Num =>
  isNum(atom) && !atom.fractional && isWhole(atom.value);

const word = (value: Dec, fractional: boolean): Num => ({
  kind: 'num',
  value,
  source: 'word',
  english: null,
  fractional,
  literal: false,
});

/** "one and a half", "two and half": a whole number plus one half. */
function joinHalves(atoms: readonly Atom[]): Atom[] {
  const out: Atom[] = [];
  for (let i = 0; i < atoms.length; i += 1) {
    const atom = atoms[i] as Atom;
    const article = atoms[i + 2]?.kind === 'a' ? 1 : 0;
    const half = atoms[i + 2 + article];
    const halfFollows = isNum(half) && half.fractional && cmpDec(half.value, HALF) === 0;
    if (wholeNum(atom) && atoms[i + 1]?.kind === 'and' && halfFollows) {
      out.push(word(addDec(atom.value, HALF), true));
      i += 2 + article;
    } else {
      out.push(atom);
    }
  }
  return out;
}

/** "a hundred" is one hundred; the "a" in "half a" says nothing. Any other "a" is refused. */
function dropArticles(atoms: readonly Atom[]): Atom[] | null {
  const out: Atom[] = [];
  for (const [i, atom] of atoms.entries()) {
    if (atom.kind !== 'a') {
      out.push(atom);
      continue;
    }
    const before = atoms[i - 1];
    if (atoms[i + 1]?.kind === 'mult') out.push(word(ONE, false));
    else if (!(isNum(before) && before.fractional && i === atoms.length - 1)) return null;
  }
  return out;
}

/** "twenty five" and "twenty-five" are 25. Hindi has a word for each number, so this is English only. */
function joinEnglishTens(atoms: readonly Atom[]): Atom[] {
  const out: Atom[] = [];
  for (let i = 0; i < atoms.length; i += 1) {
    const atom = atoms[i] as Atom;
    const dash = atoms[i + 1]?.kind === 'dash' ? 1 : 0;
    const unit = atoms[i + 1 + dash];
    const unitFollows = isNum(unit) && unit.english === 'unit' && unit.value.units > 0n;
    if (isNum(atom) && atom.english === 'tens' && unitFollows) {
      out.push(word(addDec(atom.value, unit.value), false));
      i += 1 + dash;
    } else {
      out.push(atom);
    }
  }
  return out;
}

/**
 * "one hundred and fifty", "ek lakh aur pachas": an "and" between a
 * multiplier and a number joins them, and marks the number as meant
 * literally (1,00,050, not 1,50,000). Any other "and" is refused.
 */
function dropAnd(atoms: readonly Atom[]): Atom[] | null {
  const out: Atom[] = [];
  for (const [i, atom] of atoms.entries()) {
    const after = atoms[i + 1];
    if (atom.kind !== 'and') {
      out.push(atoms[i - 1]?.kind === 'and' && isNum(atom) ? { ...atom, literal: true } : atom);
    } else if (atoms[i - 1]?.kind !== 'mult' || !isNum(after)) {
      return null;
    }
  }
  return out;
}

/** "5k", "1.5L": k and L only ever follow digits. */
function kFollowsDigits(atoms: readonly Atom[]): boolean {
  return atoms.every((atom, i) => {
    if (atom.kind !== 'mult' || !atom.digitsOnly) return true;
    const before = atoms[i - 1];
    return isNum(before) && before.source === 'digits';
  });
}

/** Applies the joining rules, in order, before the number is composed. */
export function combineAtoms(atoms: readonly Atom[]): AtomsReading {
  const articles = dropArticles(joinHalves(atoms));
  if (articles === null) return FAIL;
  const joined = dropAnd(joinEnglishTens(articles));
  if (joined === null || !kFollowsDigits(joined)) return FAIL;
  return { ok: true, atoms: joined };
}
