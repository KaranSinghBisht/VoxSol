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

/** "SOL ko", "USDC se", "USDC ka", "USDC to SOL": the token before these is the one paid. */
function sideFromNext(next: Word | undefined): Side | null {
  if (!is(next, 'marker')) return null;
  const { which } = next.role;
  if (which === 'ko' || which === 'se' || which === 'ka' || which === 'to') return 'from';
  return which === 'mein' ? 'to' : null;
}

/** "to SOL", "into SOL", "kitna SOL", "how much USDC", "with USDC", "for 2 SOL". */
function sideFromBefore(before: Word | undefined, flavor: Flavor): Side | null {
  if (is(before, 'question') && before.role.which === 'how_much') return 'to';
  if (!is(before, 'marker')) return null;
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

/** The side a token's neighbours give it. A token amount's words count as part of the token. */
function sideOf(
  words: readonly Word[],
  mention: Mention,
  slot: AmountSlot,
  flavor: Flavor,
): Side | null {
  const at = mention.word.index;
  const start = slot.counted === mention.symbol && slot.start < at ? slot.start : at;
  return (
    sideFromNext(words[at + 1]) ??
    sideFromBefore(words[start - 1], flavor) ??
    sideFromVerb(words[at + 1]) ??
    sideFromVerb(words[start - 1])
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

/**
 * One named token: its side, or the flavor's, against its default counter
 * token. A swap with one token ("swap 1 SOL") says nothing about the other.
 */
function oneToken(
  mention: Mention,
  side: Side | null,
  slot: AmountSlot,
  flavor: Flavor,
): Direction {
  const byFlavor: Partial<Record<Flavor, Side>> = {
    buy: 'to',
    sell: 'from',
    quote: slot.counted === mention.symbol ? 'from' : 'to',
  };
  const resolved = side ?? byFlavor[flavor] ?? null;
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
  const tiedSide = slot.tied === a.symbol ? objectSide(flavor) : null;
  const sideA = tiedSide ?? sideOf(words, a, slot, flavor);
  if (b === undefined) return oneToken(a, sideA, slot, flavor);
  const sideB = slot.tied === b.symbol ? objectSide(flavor) : sideOf(words, b, slot, flavor);
  return twoTokens(a, b, [sideA, sideB], flavor);
}
