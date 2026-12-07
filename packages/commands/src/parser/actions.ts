import type { Action } from '../lexicon/actions';
import { is, type Word } from './roles';

/** How a trade was asked for: it decides which named token is paid and which is received. */
export type Flavor = 'buy' | 'sell' | 'swap' | 'quote';

export type Detected =
  | { readonly kind: 'send' | 'price' | 'portfolio' | 'cancel' }
  | { readonly kind: 'trade'; readonly flavor: Flavor }
  | { readonly kind: 'none' | 'many' };

type Asked = Action | 'quote';

/** "mat bhejo", "bhejo mat", "nahi bhejna", "don't send": a negated action is a cancel. */
function negated(words: readonly Word[], at: number): boolean {
  const before = words[at - 1];
  const after = words[at + 1];
  if (is(before, 'neg') || (before?.key === 'na' && is(words[at], 'verb'))) return true;
  return is(after, 'neg') && after.role.which === 'mat';
}

/** The actions the verbs ask for, a negated one as cancel. */
function verbActions(words: readonly Word[]): Asked[] {
  return words.flatMap((word) => {
    if (!is(word, 'verb')) return [];
    return [negated(words, word.index) ? 'cancel' : word.role.action];
  });
}

/**
 * Questions with "kitna" or "how much": with "milega" or "get" they ask for
 * a quote; with "paas", "have" or "wallet" for the portfolio; with "kitne
 * ka" or "how much is" for a price.
 */
function questionAction(words: readonly Word[]): Asked | null {
  const howMuch = words.find((word) => is(word, 'question') && word.role.which === 'how_much');
  if (howMuch === undefined) return null;
  const asks = (which: string): boolean =>
    words.some((word) => is(word, 'question') && word.role.which === which);
  if (asks('yield')) return 'quote';
  if (asks('have')) return 'portfolio';
  const next = words[howMuch.index + 1];
  const priced = (is(next, 'marker') && next.role.which === 'ka') || next?.key === 'is';
  return priced ? 'price' : null;
}

/** True if a conjunction ("aur", "and") stands between two verbs: two clauses, two actions. */
function joinsTwoClauses(words: readonly Word[]): boolean {
  const verbs = words.filter((word) => is(word, 'verb')).map((word) => word.index);
  const first = verbs[0];
  const last = verbs.at(-1);
  if (first === undefined || last === undefined || first === last) return false;
  return words.some((word) => is(word, 'conj') && word.index > first && word.index < last);
}

type Simple = 'send' | 'price' | 'portfolio' | 'cancel';

const isSimple = (asked: Asked): asked is Simple =>
  asked === 'send' || asked === 'price' || asked === 'portfolio' || asked === 'cancel';

function tradeFlavor(asked: ReadonlySet<Asked>): Flavor {
  if (asked.has('quote')) return 'quote';
  if (asked.has('sell')) return 'sell';
  return asked.has('buy') ? 'buy' : 'swap';
}

/**
 * The one thing a command asks for. Buying, selling and swapping words
 * together make one trade ("SOL bech ke USDC le lo"); a quote question with
 * them is a quote. Anything else together, or two clauses joined by "aur",
 * is `many`: one intent per command.
 */
export function detectAction(words: readonly Word[]): Detected {
  const question = questionAction(words);
  const asked = new Set<Asked>([...verbActions(words), ...(question === null ? [] : [question])]);
  if (asked.size === 0) return { kind: 'none' };
  if (joinsTwoClauses(words)) return { kind: 'many' };
  const simple = [...asked].filter(isSimple);
  if (simple.length === 0) return { kind: 'trade', flavor: tradeFlavor(asked) };
  const [only] = simple;
  return asked.size === 1 && only !== undefined ? { kind: only } : { kind: 'many' };
}
