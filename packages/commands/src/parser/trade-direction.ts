import type { TokenSymbol } from '@voxsol/intents';
import type { Flavor } from './actions';
import type { AmountSlot } from './amount';
import { is, type Word } from './roles';

type Side = 'from' | 'to';

interface Mention {
  readonly symbol: TokenSymbol;
  readonly word: Word;
}

export type Direction = { readonly from: TokenSymbol; readonly to: TokenSymbol } | null;

/**
 * What a token is traded against when the command names only one: SOL
 * against USDC. USDC and USDT have no default: "USDC kharido" could be paid
 * with SOL or with USDT, so it is ambiguous.
 */
export const DEFAULT_COUNTER: Readonly<Partial<Record<TokenSymbol, TokenSymbol>>> = {
  SOL: 'USDC',
};

const other = (side: Side): Side => (side === 'from' ? 'to' : 'from');

/** The side of the verb's object: what is bought is received; what is sold or swapped is paid. */
const objectSide = (flavor: Flavor): Side | null =>
  flavor === 'buy' ? 'to' : flavor === 'quote' ? null : 'from';

/** English "from" stands before its token; Hindi "se" after it. */
const isFrom = (word: Word | undefined): boolean => word?.key === 'from';

/**
 * "USDC se", "SOL mein se", "USDC to SOL": the token before these is the one
 * paid, whatever the verb. "USDC from SOL" says nothing about USDC.
 */
function paidFromNext(words: readonly Word[], at: number, flavor: Flavor): boolean {
  const next = words[at + 1];
  if (!is(next, 'marker') || isFrom(next)) return false;
  const { which } = next.role;
  const after = words[at + 2];
  if (which === 'mein') return is(after, 'marker') && after.role.which === 'se' && !isFrom(after);
  return which === 'se' || (which === 'to' && flavor !== 'buy');
}

/**
 * "SOL ko", "USDC ka SOL": the one paid; "SOL mein": the one received. But
 * what is bought is received, "ko" or not ("SOL ko kharido"), and "ka" ties
 * the token to an amount as often as to another token ("SOL ka 500 rupaye").
 */
function sideFromNext(words: readonly Word[], at: number, flavor: Flavor): Side | null {
  if (paidFromNext(words, at, flavor)) return 'from';
  const next = words[at + 1];
  if (!is(next, 'marker')) return null;
  const { which } = next.role;
  if (which === 'mein') return 'to';
  if (which === 'ko') return flavor === 'buy' ? 'to' : 'from';
  if (which !== 'ka') return null;
  return flavor === 'buy' && !is(words[at + 2], 'asset') ? null : 'from';
}

/** "to SOL", "into SOL", "from my SOL", "kitna SOL", "how much USDC", "with USDC", "for 2 SOL". */
function sideFromBefore(before: Word | undefined, flavor: Flavor): Side | null {
  if (is(before, 'question') && before.role.which === 'how_much') return 'to';
  if (!is(before, 'marker')) return null;
  if (isFrom(before)) return 'from';
  const { which } = before.role;
  if (which === 'to') return 'to';
  if (which === 'with') return 'from';
  // "swap SOL for USDC" names what is received; "buy SOL for 50 USDC" what is paid.
  if (which === 'for') return flavor === 'buy' || flavor === 'quote' ? 'from' : 'to';
  return null;
}

/** "SOL kharido", "buy SOL" name what is received; "SOL bech do", "sell SOL" what is paid. */
function sideFromVerb(verb: Word | undefined): Side | null {
  if (!is(verb, 'verb') && !is(verb, 'subjunctive')) return null;
  if (verb.role.action === 'buy') return 'to';
  return verb.role.action === 'sell' ? 'from' : null;
}

/** The word before a token, or before its amount or "my": "from 2 SOL", "from my SOL". */
function wordBefore(words: readonly Word[], mention: Mention, slot: AmountSlot): Word | undefined {
  const at = mention.word.index;
  const start = slot.counted === mention.symbol && slot.start < at ? slot.start : at;
  const before = words[start - 1];
  return is(before, 'possessive') ? words[start - 2] : before;
}

/** The side a token's neighbours give it. A token amount's words count as part of the token. */
function sideOf(
  words: readonly Word[],
  mention: Mention,
  slot: AmountSlot,
  flavor: Flavor,
): Side | null {
  const at = mention.word.index;
  const before = wordBefore(words, mention, slot);
  return (
    sideFromNext(words, at, flavor) ??
    sideFromBefore(before, flavor) ??
    sideFromVerb(words[at + 1]) ??
    sideFromVerb(before)
  );
}

/** Two named tokens: what their neighbours say about each must agree. */
function twoTokens(
  a: Mention,
  b: Mention,
  sides: readonly [Side | null, Side | null],
  flavor: Flavor,
): Direction {
  const [sideA, sideB] = sides;
  let first = sideA ?? (sideB === null ? null : other(sideB));
  // "swap SOL for USDC", "sell SOL for USDC": with no marker, the first is paid.
  if (first === null && (flavor === 'swap' || flavor === 'sell')) first = 'from';
  if (first === null || sideB === first) return null;
  return first === 'from' ? { from: a.symbol, to: b.symbol } : { from: b.symbol, to: a.symbol };
}

/** Words that put a token on the side the verb does not: "SOL se ... kharido", "sell $50 to SOL". */
function opposesVerb(
  words: readonly Word[],
  mention: Mention,
  slot: AmountSlot,
  flavor: Flavor,
): boolean {
  const { index } = mention.word;
  const next = words[index + 1];
  const before = sideFromBefore(wordBefore(words, mention, slot), flavor);
  if (flavor === 'buy') return before === 'from' || paidFromNext(words, index, flavor);
  return before === 'to' || (is(next, 'marker') && next.role.which === 'liye');
}

const tradeVerbs = (words: readonly Word[]): Word[] =>
  words.filter((word) => is(word, 'verb') && sideFromVerb(word) !== null);

/** Both a buying and a selling verb: "bech ke 500 rupaye ka SOL kharido". */
const buysAndSells = (words: readonly Word[]): boolean =>
  new Set(tradeVerbs(words).map(sideFromVerb)).size > 1;

/**
 * The side of the only token named. Buying or selling it settles that: what
 * is bought is received and what is sold is paid, over "mein", "ka" or "ko"
 * ("SOL mein 500 rupaye bech do"). Null where the words oppose the verb, or
 * where there are two verbs and the last, the order itself, is not next to
 * the token ("SOL kharid ke bech do").
 */
function onlySide(
  words: readonly Word[],
  mention: Mention,
  slot: AmountSlot,
  flavor: Flavor,
): Side | null {
  if (flavor === 'quote') {
    return (
      sideOf(words, mention, slot, flavor) ?? (slot.counted === mention.symbol ? 'from' : 'to')
    );
  }
  if (flavor === 'swap') {
    return slot.tied === mention.symbol ? 'from' : sideOf(words, mention, slot, flavor);
  }
  if (buysAndSells(words)) {
    const next = words[mention.word.index + 1];
    return tradeVerbs(words).at(-1) === next ? sideFromVerb(next) : null;
  }
  return opposesVerb(words, mention, slot, flavor) ? null : objectSide(flavor);
}

/**
 * One named token, against its default counter token. A swap with one token
 * ("swap 1 SOL") says nothing about the other.
 */
function oneToken(mention: Mention, resolved: Side | null): Direction {
  const counter = DEFAULT_COUNTER[mention.symbol];
  if (resolved === null || counter === undefined) return null;
  const { symbol } = mention;
  return resolved === 'from' ? { from: symbol, to: counter } : { from: counter, to: symbol };
}

/** The first mention of each named token, in order. */
export function firstMentions(words: readonly Word[]): Mention[] {
  const mentions: Mention[] = [];
  for (const word of words) {
    if (is(word, 'asset') && !mentions.some((mention) => mention.symbol === word.role.symbol)) {
      mentions.push({ symbol: word.role.symbol, word });
    }
  }
  return mentions;
}

/**
 * A token tied to the amount ("100 USDC ka SOL", "50 USDC worth of SOL",
 * "500 rupaye ka SOL") is the verb's object: bought, it is received; sold or
 * swapped, it is paid. The token the amount counts is then the other side.
 */
function fromTie(slot: AmountSlot, flavor: Flavor): Direction | undefined {
  const side = objectSide(flavor);
  if (slot.tied === null || slot.counted === null || side === null) return undefined;
  if (slot.tied === slot.counted) return null;
  return side === 'to'
    ? { from: slot.counted, to: slot.tied }
    : { from: slot.tied, to: slot.counted };
}

/** Which token is paid and which received, or null when the command does not say. */
export function direction(words: readonly Word[], slot: AmountSlot, flavor: Flavor): Direction {
  const tie = fromTie(slot, flavor);
  if (tie !== undefined) return tie;
  const [a, b, ...more] = firstMentions(words);
  if (a === undefined || more.length > 0) return null;
  if (b === undefined) return oneToken(a, onlySide(words, a, slot, flavor));
  // "SOL bech ke 500 rupaye ka USDC kharido": with two verbs, each token has its own.
  const tiedSide = buysAndSells(words) ? null : objectSide(flavor);
  const sideA = (slot.tied === a.symbol ? tiedSide : null) ?? sideOf(words, a, slot, flavor);
  const sideB = (slot.tied === b.symbol ? tiedSide : null) ?? sideOf(words, b, slot, flavor);
  return twoTokens(a, b, [sideA, sideB], flavor);
}
