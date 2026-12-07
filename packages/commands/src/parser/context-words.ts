import { amountRole } from '../numbers/atoms';
import type { Token } from '../text/tokenize';
import type { Role, Word } from './roles';

/** Marks that, touching an amount, change it: "~500", "<500", "≈ ₹500", "−500", "+500". */
const SIGNS = new Set(['-', '~', '∼', '<', '>', '≈', '≅', '≤', '≥', '±', '+']);
/** "like 500", "koi 500": about 500. Elsewhere ("I'd like to", "koi zarurat nahi") a filler. */
const APPROXIMATE = new Set(['like', 'koi', 'कोई']);
/** "bas" is "only" before an amount, "stop" in "bas karo" or on its own at the end. */
const BAS = new Set(['bas', 'बस']);
const DO_IT = new Set([
  'kar',
  'karo',
  'karein',
  'karen',
  'kijiye',
  'kijie',
  'कर',
  'करो',
  'करें',
  'कीजिए',
]);
/** "toh" opens a sentence as "so"; after anything else it ends a condition ("200 ho toh bech do"). */
const SO = new Set(['toh', 'tho', 'तो']);
/** "bhejne the": Hindi "were" after an infinitive, which English "the" never follows. */
const INFINITIVE = /(?:ne|na|ने|ना)$/u;
/** Kinds that do not make a sentence start: "achha toh", "bhai, toh". */
const OPENERS = new Set(['filler', 'punct', 'honorific']);
const AMOUNT_START = new Set(['num', 'mult', 'prefix', 'point']);

const startsAmount = (token: Token | undefined): boolean => {
  if (token === undefined) return false;
  const role = amountRole(token.key);
  return (role !== null && AMOUNT_START.has(role)) || token.key === '₹' || token.key === '$';
};

/** A sign touching an amount modifies it; a hyphen between numbers is a range; elsewhere a pause. */
function signRole(token: Token, prev: Word | undefined, next: Token | undefined): Role | null {
  if (!SIGNS.has(token.key)) return null;
  const afterAmount = prev?.role.kind === 'amount';
  if (token.key === '-' && afterAmount && startsAmount(next)) return { kind: 'amount' };
  if (startsAmount(next) || afterAmount) return { kind: 'modifier' };
  return token.key === '-' ? { kind: 'punct' } : { kind: 'symbol' };
}

/**
 * Filler words whose meaning depends on where they stand: "like" and "koi"
 * before an amount, "bas" as "stop", "toh" after a condition, "the" after
 * an infinitive, and "%" as a share.
 */
export function positionRole(
  token: Token,
  before: readonly Word[],
  next: Token | undefined,
): Role | null {
  const prev = before.at(-1);
  const sign = signRole(token, prev, next);
  if (sign !== null) return sign;
  if (token.key === '%') return { kind: 'percent' };
  if (APPROXIMATE.has(token.key))
    return startsAmount(next) ? { kind: 'modifier' } : { kind: 'filler' };
  if (BAS.has(token.key)) {
    const stop = next === undefined || next.punct || DO_IT.has(next.key);
    return stop ? { kind: 'verb', action: 'cancel', stem: false } : { kind: 'filler' };
  }
  if (SO.has(token.key)) {
    const opens = before.every((word) => OPENERS.has(word.role.kind));
    return opens ? { kind: 'filler' } : { kind: 'condition' };
  }
  if (token.key === 'the' && prev !== undefined && INFINITIVE.test(prev.key))
    return { kind: 'timing' };
  return null;
}
