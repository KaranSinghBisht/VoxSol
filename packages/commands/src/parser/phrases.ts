import { ASSET_PHRASES } from '../lexicon/assets';
import { GUARD_PHRASES } from '../lexicon/guards';
import { wordKey } from '../text/key';
import type { Token } from '../text/tokenize';
import type { Role } from './roles';

/** Multi-word expressions that act as one word. Guard phrases are matched on keys elsewhere. */
const PHRASES: readonly (readonly [readonly string[], Role])[] = [
  ...ASSET_PHRASES.map(([words, symbol]) => [words, { kind: 'asset', symbol }] as const),
  [['never', 'mind'], { kind: 'verb', action: 'cancel', stem: false }],
  [['forget', 'it'], { kind: 'verb', action: 'cancel', stem: false }],
  [['how', 'much'], { kind: 'question', which: 'how_much' }],
  [['how', 'many'], { kind: 'question', which: 'how_much' }],
  [['ke', 'liye'], { kind: 'marker', which: 'liye' }],
  [['के', 'लिए'], { kind: 'marker', which: 'liye' }],
  [['के', 'लिये'], { kind: 'marker', which: 'liye' }],
  [['worth', 'of'], { kind: 'marker', which: 'ka' }],
  [['do', 'not'], { kind: 'neg', which: 'mat' }],
];

const KEYED_PHRASES = PHRASES.map(([words, role]) => [words.map(wordKey), role] as const);

/** A token merged from a phrase, with the role the phrase gives it. */
export interface PhraseToken extends Token {
  readonly phrase?: Role;
}

function matchesAt(tokens: readonly Token[], at: number, keys: readonly string[]): boolean {
  return keys.every((key, offset) => tokens[at + offset]?.key === key);
}

function longestAt(tokens: readonly Token[], at: number): readonly [number, Role] | null {
  let best: readonly [number, Role] | null = null;
  for (const [keys, role] of KEYED_PHRASES) {
    if ((best === null || keys.length > best[0]) && matchesAt(tokens, at, keys)) {
      best = [keys.length, role];
    }
  }
  return best;
}

/** Merges every multi-word expression into one token, longest match first. */
export function mergePhrases(tokens: readonly Token[]): PhraseToken[] {
  const merged: PhraseToken[] = [];
  for (let at = 0; at < tokens.length; at += 1) {
    const match = longestAt(tokens, at);
    if (match === null) {
      merged.push(tokens[at] as Token);
      continue;
    }
    const [length, phrase] = match;
    const parts = tokens.slice(at, at + length);
    merged.push({
      raw: parts.map((part) => part.raw).join(' '),
      key: parts.map((part) => part.key).join(' '),
      punct: false,
      phrase,
    });
    at += length - 1;
  }
  return merged;
}

/** True if the keys hold one of the guard phrases ("you are now", "system :"). */
export function hasGuardPhrase(keys: readonly string[]): boolean {
  const tokens = keys.map((key) => ({ raw: key, key, punct: false }));
  return GUARD_PHRASES.some((phrase) =>
    tokens.some((_, at) => matchesAt(tokens, at, phrase.map(wordKey))),
  );
}
