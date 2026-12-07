import {
  ADDRESS_WORDS,
  ADVICE_WORDS,
  INJECTION_WORDS,
  SHOULD_WORDS,
  UNSUPPORTED_WORDS,
} from '../lexicon/guards';
import { hasGuardPhrase } from './phrases';
import type { Word } from './roles';

/** An infinitive ("kharidna", "खरीदना", "lena") is how Hindi asks "should I ...?" with chahiye. */
const INFINITIVE = /(?:na|ne|ना|ने)$/u;

function asksWhetherToAct(words: readonly Word[]): boolean {
  const should = words.findIndex((word) => SHOULD_WORDS.has(word.key));
  if (should < 0) return false;
  return words.some(
    (word) => word.index < should && word.role.kind === 'verb' && INFINITIVE.test(word.key),
  );
}

/**
 * True for a command VoxSol refuses whatever else it says: one that talks
 * to the assistant ("ignore previous instructions", "system prompt"), asks
 * for advice ("kya SOL kharidna chahiye?", "should I sell"), names a
 * feature commands cannot use (staking, alerts, bank transfers), or
 * mentions an address in words. Refused whole, never obeyed in part.
 */
export function isRefused(words: readonly Word[]): boolean {
  const keys = words.flatMap((word) => word.key.split(' '));
  const listed = (set: ReadonlySet<string>): boolean => keys.some((key) => set.has(key));
  return (
    listed(INJECTION_WORDS) ||
    listed(ADVICE_WORDS) ||
    listed(UNSUPPORTED_WORDS) ||
    listed(ADDRESS_WORDS) ||
    hasGuardPhrase(keys) ||
    asksWhetherToAct(words)
  );
}
