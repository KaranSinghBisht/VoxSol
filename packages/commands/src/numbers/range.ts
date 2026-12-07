import type { Atom } from './atoms';
import { highestMult, readComposite, type Composed } from './compose';
import { cmpDec, dec, mulDec } from './decimal';

/**
 * Whether `atoms`, cut in two at `cut`, read as two whole-shaped numbers,
 * the smaller first, on the same scale: "do | teen sau" is 2 to 3 hundred,
 * "sau | do sau" 100 to 200. A fraction word on either side is not a range.
 */
function rangeAt(atoms: readonly Atom[], cut: number): boolean {
  const leftAtoms = atoms.slice(0, cut);
  const rightAtoms = atoms.slice(cut);
  const left = readComposite(leftAtoms, true);
  const right = readComposite(rightAtoms, true);
  if (!left.ok || !right.ok || left.fractional || right.fractional) return false;
  const leftMult = highestMult(leftAtoms);
  const rightMult = highestMult(rightAtoms);
  if (leftMult !== null && leftMult !== rightMult) return false;
  const scale = leftMult === null && rightMult !== null ? dec(rightMult) : dec(1);
  return cmpDec(mulDec(left.value, scale), right.value) < 0;
}

/**
 * Two numbers side by side, the smaller first: "do teen" (2 or 3), "das
 * bees hazaar", "5-10". Hindi uses this for "two or three"; it has no single
 * value.
 */
function readsAsRange(atoms: readonly Atom[]): boolean {
  for (let cut = 1; cut < atoms.length; cut += 1) if (rangeAt(atoms, cut)) return true;
  return false;
}

/**
 * Composes a number with no decimal point. A hyphen left between numbers
 * ("do-teen", "5-10") marks a range, and so do two numbers side by side
 * that make no single number ("do teen sau"): both are ambiguous. Any other
 * failure stays `not_a_number`.
 */
export function composeWhole(atoms: readonly Atom[]): Composed {
  const dash = atoms.findIndex((atom) => atom.kind === 'dash');
  if (dash >= 0) {
    const pieces = [...atoms.slice(0, dash), ...atoms.slice(dash + 1)];
    return { ok: false, reason: readsAsRange(pieces) ? 'ambiguous' : 'not_a_number' };
  }
  const strict = readComposite(atoms, true);
  if (strict.ok || strict.reason === 'ambiguous') return strict;
  return readsAsRange(atoms) ? { ok: false, reason: 'ambiguous' } : strict;
}
