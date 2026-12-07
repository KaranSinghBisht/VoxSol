import { LIGHT_VERBS, PARTICLES_AFTER_STEM, QUESTION_WORDS, VERBS } from '../lexicon/actions';
import { ASSET_WORDS, COIN_WORDS, OTHER_ASSETS } from '../lexicon/assets';
import {
  ALL_OF_IT,
  CONJUNCTIONS,
  FIAT_WORDS,
  FILLERS,
  HONORIFICS,
  MARKERS,
  NEGATIONS,
  POSSESSIVES,
  VAGUE_AMOUNTS,
} from '../lexicon/grammar';
import { amountRole } from '../numbers/atoms';
import { wordKey } from '../text/key';
import type { Token } from '../text/tokenize';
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
  const light = LIGHT_VERBS.get(key);
  if (light !== undefined) return { kind: 'light', stem: light };
  const question = QUESTION_WORDS.get(key);
  if (question !== undefined) return { kind: 'question', which: question };
  const marker = MARKERS.get(key);
  if (marker !== undefined) return { kind: 'marker', which: marker };
  const negation = NEGATIONS.get(key);
  if (negation !== undefined) return { kind: 'neg', which: negation };
  return grammarRole(key);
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

/**
 * Words whose role depends on their neighbours: "do" (two, or the particle
 * in "bhej do", or English "do I"), "k" (thousand, after digits only), "a"
 * and "and" ("a hundred", "one and a half"), and a hyphen between numbers.
 */
function contextRole(token: Token, prev: Word | undefined, next: Token | undefined): Role | null {
  const nextRole = next === undefined ? null : amountRole(next.key);
  if (PARTICLES_AFTER_STEM.has(token.key) && afterStem(prev)) return { kind: 'particle' };
  if (token.key === 'do' && ENGLISH_AUX_SUBJECTS.has(next?.key ?? '')) return { kind: 'filler' };
  if (token.key === 'k') return isDigits(prev) ? { kind: 'amount' } : { kind: 'word' };
  if (token.key === 'a') {
    const amount = nextRole === 'mult' || (prev?.key === 'half' && nextRole === null);
    return amount ? { kind: 'amount' } : { kind: 'filler' };
  }
  const between = prev?.role.kind === 'amount' && nextRole !== null;
  if (token.key === 'and' && between) return { kind: 'amount' };
  if (token.key === '-') return between ? { kind: 'amount' } : { kind: 'punct' };
  return null;
}

function roleOf(token: PhraseToken, prev: Word | undefined, next: Token | undefined): Role {
  if (token.phrase !== undefined) return token.phrase;
  const contextual = contextRole(token, prev, next);
  if (contextual !== null) return contextual;
  if (token.punct) return { kind: 'punct' };
  const amount = amountRole(token.key);
  if (amount === 'num' || amount === 'mult' || amount === 'prefix' || amount === 'point') {
    return { kind: 'amount' };
  }
  return lexiconRole(token.key) ?? { kind: 'word' };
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
    const role = roleOf(token, words.at(-1), merged[index + 1]);
    words.push({ raw: token.raw, key: token.key, punct: token.punct, role, index });
  }
  return words;
}
