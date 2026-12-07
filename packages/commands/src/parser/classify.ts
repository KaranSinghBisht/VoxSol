import {
  LIGHT_VERBS,
  PARTICLES_AFTER_STEM,
  QUESTION_WORDS,
  SUBJUNCTIVE_VERBS,
  VERBS,
} from '../lexicon/actions';
import { ASSET_WORDS, COIN_WORDS, OTHER_ASSETS } from '../lexicon/assets';
import {
  ALL_OF_IT,
  CONJUNCTIONS,
  FIAT_WORDS,
  FILLERS,
  HONORIFICS,
  LIST_WORDS,
  MARKERS,
  MONEY_WORDS,
  NEGATIONS,
  POSSESSIVES,
  VAGUE_AMOUNTS,
} from '../lexicon/grammar';
import { CONDITION_WORDS, MODIFIER_WORDS, TIMING_WORDS } from '../lexicon/guards';
import { amountRole } from '../numbers/atoms';
import { wordKey } from '../text/key';
import type { Token } from '../text/tokenize';
import { positionRole } from './context-words';
import { mergePhrases, type PhraseToken } from './phrases';
import type { Role, Word } from './roles';

const ENGLISH_AUX_SUBJECTS = new Set(['i', 'you', 'we', 'they', 'not']);

/** The role a word has from the lexicon alone, or null if no table knows it. */
function lexiconRole(key: string): Role | null {
  const symbol = ASSET_WORDS.get(key);
  if (symbol !== undefined) return { kind: 'asset', symbol };
  if (OTHER_ASSETS.has(key)) return { kind: 'other_asset' };
  const unit = FIAT_WORDS.get(key);
  if (unit !== undefined) return { kind: 'fiat', unit };
  const verb = VERBS.get(key);
  if (verb !== undefined) return { kind: 'verb', ...verb };
  const wish = SUBJUNCTIVE_VERBS.get(key);
  if (wish !== undefined) return { kind: 'subjunctive', action: wish };
  const light = LIGHT_VERBS.get(key);
  if (light !== undefined) return { kind: 'light', stem: light };
  const question = QUESTION_WORDS.get(key);
  if (question !== undefined) return { kind: 'question', which: question };
  const marker = MARKERS.get(key);
  if (marker !== undefined) return { kind: 'marker', which: marker };
  const negation = NEGATIONS.get(key);
  if (negation !== undefined) return { kind: 'neg', which: negation };
  return meaningRole(key) ?? grammarRole(key);
}

function meaningRole(key: string): Role | null {
  if (TIMING_WORDS.has(key)) return { kind: 'timing' };
  if (CONDITION_WORDS.has(key)) return { kind: 'condition' };
  if (MODIFIER_WORDS.has(key)) return { kind: 'modifier' };
  if (MONEY_WORDS.has(key)) return { kind: 'money' };
  if (LIST_WORDS.has(key)) return { kind: 'list' };
  return null;
}

function grammarRole(key: string): Role | null {
  if (CONJUNCTIONS.has(key)) return { kind: 'conj' };
  if (ALL_OF_IT.has(key)) return { kind: 'all' };
  if (VAGUE_AMOUNTS.has(key)) return { kind: 'vague' };
  if (POSSESSIVES.has(key)) return { kind: 'possessive' };
  if (HONORIFICS.has(key)) return { kind: 'honorific' };
  if (FILLERS.has(key)) return { kind: 'filler' };
  if (COIN_WORDS.has(key)) return { kind: 'coin' };
  if (PARTICLES_AFTER_STEM.has(key)) return { kind: 'particle' };
  return null;
}

const afterStem = (prev: Word | undefined): boolean =>
  (prev?.role.kind === 'verb' || prev?.role.kind === 'light') && prev.role.stem;

const isDigits = (word: Word | undefined): boolean =>
  word?.role.kind === 'amount' && /^[\d.,]+$/.test(word.key);

const AMOUNT_KINDS = new Set(['num', 'mult', 'prefix', 'point', 'dash']);

/** True if `next` continues an amount: a number, a multiplier, a token, a currency, or "ka". */
function continuesAmount(next: Token | undefined): boolean {
  if (next === undefined) return false;
  const role = amountRole(next.key);
  if (role !== null && AMOUNT_KINDS.has(role)) return true;
  const lexicon = lexiconRole(next.key);
  const ka = lexicon?.kind === 'marker' && lexicon.which === 'ka';
  return ka || lexicon?.kind === 'asset' || lexicon?.kind === 'fiat';
}

/**
 * "do" is the particle in "bhej do"; English "do" before "I"; two before an
 * amount ("do SOL", "do hazaar"); and otherwise "give" ("Rahul ko 2 SOL do").
 */
function doRole(prev: Word | undefined, next: Token | undefined): Role {
  if (afterStem(prev)) return { kind: 'particle' };
  if (ENGLISH_AUX_SUBJECTS.has(next?.key ?? '')) return { kind: 'filler' };
  if (continuesAmount(next)) return { kind: 'amount' };
  return { kind: 'verb', action: 'send', stem: false };
}

/**
 * Words whose role depends on their neighbours: "do" (see doRole), "k" and
 * "L" (after digits only), "a" and "and" ("a hundred", "one and a half",
 * "ek lakh aur pachas"), and a hyphen between numbers.
 */
function contextRole(token: Token, before: readonly Word[], next: Token | undefined): Role | null {
  const prev = before.at(-1);
  const positional = positionRole(token, before, next);
  if (positional !== null) return positional;
  const nextRole = next === undefined ? null : amountRole(next.key);
  if (token.key === 'do' || token.key === 'दो') return doRole(prev, next);
  if (PARTICLES_AFTER_STEM.has(token.key) && afterStem(prev)) return { kind: 'particle' };
  if (token.key === 'k' || token.key === 'l') {
    return isDigits(prev) ? { kind: 'amount' } : { kind: 'word' };
  }
  if (token.key === 'a') {
    const amount = nextRole === 'mult' || (prev?.key === 'half' && nextRole === null);
    return amount ? { kind: 'amount' } : { kind: 'filler' };
  }
  const between = prev?.role.kind === 'amount' && nextRole !== null;
  if (amountRole(token.key) === 'and' && between) return { kind: 'amount' };
  return null;
}

/** A token with no letter or digit that no table knows: an emoji, "#", "*". Never ignored. */
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

function roleOf(token: PhraseToken, before: readonly Word[], next: Token | undefined): Role {
  if (token.phrase !== undefined) return token.phrase;
  const contextual = contextRole(token, before, next);
  if (contextual !== null) return contextual;
  if (token.punct) return { kind: 'punct' };
  const amount = amountRole(token.key);
  if (amount === 'num' || amount === 'mult' || amount === 'prefix' || amount === 'point') {
    return { kind: 'amount' };
  }
  const known = lexiconRole(token.key);
  if (known !== null) return known;
  return LETTER_OR_DIGIT.test(token.key) ? { kind: 'word' } : { kind: 'symbol' };
}

/** Kinds of word that carry grammar, not identity: a saved name made only of these is unclear. */
const FUNCTION_KINDS = new Set([
  'filler',
  'particle',
  'light',
  'marker',
  'conj',
  'neg',
  'all',
  'vague',
  'possessive',
  'question',
  'money',
  'list',
  'timing',
  'condition',
  'modifier',
]);

/** True for a word that, in a saved name, could also be read as grammar: "Abhi", "Zara", "Sab", "Me". */
export function isFunctionWord(key: string): boolean {
  const role = lexiconRole(key);
  return role !== null && FUNCTION_KINDS.has(role.kind);
}

/** True for a word some lexicon knows (an amount word, a token, a verb, a filler...). */
export function isKnownWord(word: string): boolean {
  const key = wordKey(word);
  return amountRole(key) !== null || lexiconRole(key) !== null;
}

/** Merges phrases, then gives each token its role, left to right. */
export function classify(tokens: readonly Token[]): Word[] {
  const merged = mergePhrases(tokens);
  const words: Word[] = [];
  for (const [index, token] of merged.entries()) {
    const role = roleOf(token, words, merged[index + 1]);
    words.push({ raw: token.raw, key: token.key, punct: token.punct, role, index });
  }
  return words;
}
