import type { TokenSymbol } from '@voxsol/intents/tokens';
import type { Action, QuestionWord } from '../lexicon/actions';
import type { Marker } from '../lexicon/grammar';
import type { Token } from '../text/tokenize';

/** What a token does in a command, decided from the lexicon and its neighbours. */
export type Role =
  | { readonly kind: 'amount' }
  | { readonly kind: 'asset'; readonly symbol: TokenSymbol }
  | { readonly kind: 'other_asset' }
  | { readonly kind: 'coin' }
  | { readonly kind: 'fiat'; readonly unit: 'inr' | 'usd' }
  | { readonly kind: 'verb'; readonly action: Action; readonly stem: boolean }
  /** "bhejun", "kharidun": asks whether to act. */
  | { readonly kind: 'subjunctive'; readonly action: Action }
  | { readonly kind: 'light'; readonly stem: boolean }
  | { readonly kind: 'question'; readonly which: QuestionWord }
  | { readonly kind: 'marker'; readonly which: Marker }
  | { readonly kind: 'conj' }
  | { readonly kind: 'neg'; readonly which: 'nahi' | 'mat' }
  | { readonly kind: 'all' }
  | { readonly kind: 'vague' }
  | { readonly kind: 'possessive' }
  | { readonly kind: 'honorific' }
  | { readonly kind: 'filler' }
  | { readonly kind: 'particle' }
  | { readonly kind: 'money' }
  | { readonly kind: 'list' }
  | { readonly kind: 'timing' }
  | { readonly kind: 'condition' }
  | { readonly kind: 'modifier' }
  | { readonly kind: 'punct' }
  /** "%" after an amount: a share of a holding. */
  | { readonly kind: 'percent' }
  /** Any other mark that is not sentence punctuation: emoji, "#", "*", a stray "~". Never ignored. */
  | { readonly kind: 'symbol' }
  /** A word of the recipient's saved name, once matched: never a token or an amount. */
  | { readonly kind: 'name' }
  /** Not in any lexicon: a name, most likely. */
  | { readonly kind: 'word' };

export type RoleKind = Role['kind'];

/** A token with its role and its position in the command. */
export interface Word extends Token {
  readonly role: Role;
  readonly index: number;
}

export const is = <K extends RoleKind>(
  word: Word | undefined,
  kind: K,
): word is Word & { readonly role: Extract<Role, { kind: K }> } => word?.role.kind === kind;

/** True for a word that may be part of a contact's name as said: a word no lexicon knows, or an honorific. */
export const isNameWord = (word: Word | undefined): boolean =>
  is(word, 'word') || is(word, 'honorific');
