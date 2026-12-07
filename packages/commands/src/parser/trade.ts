import type { Intent, TokenSymbol, UnknownReason } from '@voxsol/intents';
import type { Flavor } from './actions';
import { findAmount, type AmountSlot } from './amount';
import { is, type Word } from './roles';

type Side = 'from' | 'to';

interface Mention {
  readonly symbol: TokenSymbol;
  readonly word: Word;
}

type Direction = { readonly from: TokenSymbol; readonly to: TokenSymbol } | null;

/**
 * What a token is traded against when the command names only one: SOL
 * against USDC and USDC against SOL. USDT has no default: "USDT bech do"
 * could mean for USDC or for SOL.
 */
export const DEFAULT_COUNTER: Readonly<Partial<Record<TokenSymbol, TokenSymbol>>> = {
  SOL: 'USDC',
  USDC: 'SOL',
};

const unknown = (reason: UnknownReason): Intent => ({ type: 'unknown', reason });
const other = (side: Side): Side => (side === 'from' ? 'to' : 'from');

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
  if (!is(verb, 'verb')) return null;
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
  const counted = slot.amount.unit === 'token' && slot.asset === mention.symbol;
  const start = counted && slot.start < at ? slot.start : at;
  return (
    sideFromNext(words[at + 1]) ??
    sideFromBefore(words[start - 1], flavor) ??
    sideFromVerb(words[at + 1]) ??
    sideFromVerb(words[start - 1])
  );
}

/**
 * Two named tokens: what their neighbours say about each must agree. If
 * neither says, a swap or a sell pays with the first ("swap SOL for USDC");
 * a buy or a quote can't tell.
 */
function twoTokens(
  pair: readonly [Mention, Mention],
  sides: readonly [Side | null, Side | null],
  flavor: Flavor,
): Direction {
  const [a, b] = pair;
  const [sideA, sideB] = sides;
  let first = sideA ?? (sideB === null ? null : other(sideB));
  if (first === null && (flavor === 'swap' || flavor === 'sell')) first = 'from';
  if (first === null || sideB === first) return null;
  return first === 'from' ? { from: a.symbol, to: b.symbol } : { from: b.symbol, to: a.symbol };
}

/**
 * One named token: its side from its neighbours, else from the flavor (a
 * buy receives it, a sell pays it, a quote pays it when the amount counts
 * it), traded against its default counter token.
 */
function oneToken(
  mention: Mention,
  side: Side | null,
  slot: AmountSlot,
  flavor: Flavor,
): Direction {
  const counted = slot.amount.unit === 'token' && slot.asset === mention.symbol;
  const byFlavor: Partial<Record<Flavor, Side>> = {
    buy: 'to',
    sell: 'from',
    quote: counted ? 'from' : 'to',
  };
  const resolved = side ?? byFlavor[flavor] ?? null;
  const counter = DEFAULT_COUNTER[mention.symbol];
  if (resolved === null || counter === undefined) return null;
  const { symbol } = mention;
  return resolved === 'from' ? { from: symbol, to: counter } : { from: counter, to: symbol };
}

/** The first mention of each named token, in order. */
function firstMentions(words: readonly Word[]): Mention[] {
  const mentions: Mention[] = [];
  for (const word of words) {
    if (is(word, 'asset') && !mentions.some((mention) => mention.symbol === word.role.symbol)) {
      mentions.push({ symbol: word.role.symbol, word });
    }
  }
  return mentions;
}

function direction(words: readonly Word[], slot: AmountSlot, flavor: Flavor): Direction {
  const [a, b, ...more] = firstMentions(words);
  if (a === undefined || more.length > 0) return null;
  const sideA = sideOf(words, a, slot, flavor);
  if (b === undefined) return oneToken(a, sideA, slot, flavor);
  return twoTokens([a, b], [sideA, sideOf(words, b, slot, flavor)], flavor);
}

/**
 * A swap, or a quote for one. Refuses in this order: a token outside the
 * beta (`unknown_token`), the amount's problems, no token named
 * (`not_understood`), no telling which token is paid (`ambiguous`), and a
 * token amount on the side that is received ("2 SOL kharido"), which the
 * intent cannot carry (`unsupported_action`): its amount is always what is paid.
 */
export function parseTrade(words: readonly Word[], flavor: Flavor): Intent {
  if (words.some((word) => is(word, 'other_asset'))) return unknown('unknown_token');
  const found = findAmount(words, new Set());
  if (!found.ok) return unknown(found.reason);
  if (!words.some((word) => is(word, 'asset'))) return unknown('not_understood');
  const { slot } = found;
  const trade = direction(words, slot, flavor);
  if (trade === null) return unknown('ambiguous');
  if (trade.from === trade.to) return unknown('not_understood');
  if (slot.amount.unit === 'token' && slot.asset !== trade.from) {
    return unknown('unsupported_action');
  }
  return { type: flavor === 'quote' ? 'quote' : 'swap', ...trade, amount: slot.amount };
}
