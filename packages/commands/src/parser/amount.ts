import type { Amount, TokenSymbol, UnknownReason } from '@voxsol/intents';
import { FRACTIONS } from '../numbers/lexicon';
import { readAmountKeys } from '../numbers/read-amount';
import { is, type Word } from './roles';

/** The amount a command names, what it is tied to, and the words it takes up. */
export interface AmountSlot {
  readonly amount: Amount;
  /** For a token amount ("0.5 SOL"), the token counted; for rupees or dollars, null. */
  readonly counted: TokenSymbol | null;
  /** A token tied to the amount by "ka" or "worth of" ("500 rupaye ka SOL", "50 USDC worth of SOL"). */
  readonly tied: TokenSymbol | null;
  /** Where the amount's words start, so a trade can look at what comes before. */
  readonly start: number;
  /** Every word the amount takes up: its numbers, unit, tie and any amount taken back. */
  readonly indices: ReadonlySet<number>;
  /** A currency word followed by "to", "into" or "mein": rupees named as one side of a trade. */
  readonly fiatAsSide: boolean;
}

export type AmountResult =
  | { readonly ok: true; readonly slot: AmountSlot }
  | { readonly ok: false; readonly reason: UnknownReason };

const refuse = (reason: UnknownReason): AmountResult => ({ ok: false, reason });

interface Run {
  readonly start: number;
  readonly end: number;
}

const span = (run: Run): number[] =>
  Array.from({ length: run.end - run.start + 1 }, (_, i) => run.start + i);

/** Maximal runs of amount words. */
function amountRuns(words: readonly Word[]): Run[] {
  const runs: Run[] = [];
  for (const word of words) {
    if (!is(word, 'amount')) continue;
    const last = runs.at(-1);
    if (last?.end === word.index - 1)
      runs[runs.length - 1] = { start: last.start, end: word.index };
    else runs.push({ start: word.index, end: word.index });
  }
  return runs;
}

/**
 * The runs left once the corrected ones go, and the words the corrections
 * take. Hindi puts "nahi" after the amount taken back ("50 nahi, 15", "100
 * nahi 200"); English puts "not" before it ("not 50, 15").
 */
function withoutCorrections(
  words: readonly Word[],
  runs: readonly Run[],
  corrections: ReadonlySet<number>,
): { readonly kept: Run[]; readonly taken: number[] } {
  const correctsAt = (at: number, english: boolean): boolean =>
    corrections.has(at) && (words[at]?.key === 'not') === english;
  const takenBack = (run: Run): boolean =>
    correctsAt(run.end + 1, false) ||
    correctsAt(run.end + 2, false) ||
    correctsAt(run.start - 1, true);
  const kept = runs.filter((run) => !takenBack(run));
  const dropped = runs.filter(takenBack);
  return { kept, taken: [...dropped.flatMap(span), ...corrections] };
}

/** "mera aadha SOL", "half of my USDC" ("50% SOL" too): a share of a holding, which the intent cannot carry. */
function isShareOfHolding(words: readonly Word[], run: Run): boolean {
  if (!onlyHalves(words, run)) return false;
  const ofMine = words[run.end + 1]?.key === 'of' && is(words[run.end + 2], 'possessive');
  return is(words[run.start - 1], 'possessive') || ofMine;
}

/** "aadha", "half" alone: half a SOL, or half of what is held? "half a SOL" is clear. */
function onlyHalves(words: readonly Word[], run: Run): boolean {
  const keys = words.slice(run.start, run.end + 1).map((word) => word.key);
  return keys.every((key) => FRACTIONS.get(key)?.units === 5n) && !keys.includes('a');
}

/**
 * The word after a run, skipping the verb in "paanch sau bhej do rupees" so
 * a currency or token said after the verb still counts.
 */
function unitWord(words: readonly Word[], run: Run): Word | undefined {
  const next = words[run.end + 1];
  if (!is(next, 'verb')) return next;
  let after = words[run.end + 2];
  while (is(after, 'particle') || is(after, 'light')) after = words[after.index + 1];
  return is(after, 'fiat') || is(after, 'asset') ? after : next;
}

/** "Rs. 1,200": the currency before the amount, over the full stop of its abbreviation. */
function prefixWord(words: readonly Word[], run: Run): Word | undefined {
  const before = words[run.start - 1];
  return before?.key === '.' ? words[run.start - 2] : before;
}

/** A word in a token's place that is not one of the beta's tokens: "BTC", "bome", "xyz coin". */
const namesOtherToken = (word: Word | undefined): boolean =>
  is(word, 'other_asset') || is(word, 'word');

/** The token tied by "ka" or "worth of" at `at`, null if none, or `other` for one outside the beta. */
function tiedAt(
  words: readonly Word[],
  at: number,
): { symbol: TokenSymbol | null; index: number } | 'other' {
  const marker = words[at];
  if (!is(marker, 'marker') || marker.role.which !== 'ka') return { symbol: null, index: -1 };
  const next = words[at + 1];
  if (is(next, 'asset')) return { symbol: next.role.symbol, index: at + 1 };
  return namesOtherToken(next) ? 'other' : { symbol: null, index: -1 };
}

/** Rupees and dollars have two decimals: "₹1.500" is ₹1.50, or ₹1,500 with a European point. */
const tooPreciseForMoney = (words: readonly Word[], run: Run): boolean =>
  words.slice(run.start, run.end + 1).some((word) => /\.\d{3,}$/.test(word.key));

interface Unit {
  readonly unit: Amount['unit'];
  readonly counted: TokenSymbol | null;
  readonly words: readonly Word[];
}

/** What a run counts: a currency after or before it, or a token after it. */
function unitOf(words: readonly Word[], run: Run): Unit | UnknownReason {
  const after = unitWord(words, run);
  const before = prefixWord(words, run);
  if (is(after, 'fiat')) return { unit: after.role.unit, counted: null, words: [after] };
  if (is(before, 'fiat')) return { unit: before.role.unit, counted: null, words: [before] };
  if (is(after, 'asset')) return { unit: 'token', counted: after.role.symbol, words: [after] };
  // A number with nothing to say what it counts: rupees, USDC or SOL are thousands apart.
  return namesOtherToken(after) ? 'unknown_token' : 'ambiguous';
}

function slotFor(words: readonly Word[], run: Run, value: string, taken: number[]): AmountResult {
  const unit = unitOf(words, run);
  if (typeof unit === 'string') return refuse(unit);
  if (unit.unit !== 'token' && tooPreciseForMoney(words, run)) return refuse('ambiguous');
  const last = Math.max(run.end, ...unit.words.map((word) => word.index));
  const tied = tiedAt(words, last + 1);
  if (tied === 'other') return refuse('unknown_token');
  const indices = new Set([...span(run), ...unit.words.map((word) => word.index), ...taken]);
  if (tied.symbol !== null) indices.add(last + 1).add(tied.index);
  const side = words[last + 1];
  const fiatAsSide =
    unit.unit !== 'token' && is(side, 'marker') && ['to', 'mein'].includes(side.role.which);
  const amount: Amount = { value, unit: unit.unit };
  return {
    ok: true,
    slot: {
      amount,
      counted: unit.counted,
      tied: tied.symbol,
      start: run.start,
      indices,
      fiatAsSide,
    },
  };
}

const READING_REASONS: Readonly<Record<string, UnknownReason>> = {
  ambiguous: 'ambiguous',
  zero: 'needs_amount',
};

/**
 * Finds the one amount a command names and what it counts. Refuses with
 * `needs_amount` when there is none (or it is "all", "some", "50%", or a
 * share of a holding), `ambiguous` when there are two, when the number has two
 * readings, when "aadha" could be half a token or half the holding, or when
 * nothing says whether it is rupees, dollars or which token, and
 * `unknown_token` when it counts a token outside the beta.
 */
export function findAmount(words: readonly Word[], corrections: ReadonlySet<number>): AmountResult {
  if (words.some((word) => is(word, 'all') || is(word, 'vague'))) return refuse('needs_amount');
  const { kept, taken } = withoutCorrections(words, amountRuns(words), corrections);
  const [run, ...others] = kept;
  if (run === undefined) return refuse('needs_amount');
  if (others.length > 0) return refuse('ambiguous');
  if (isShareOfHolding(words, run) || is(words[run.end + 1], 'percent')) {
    return refuse('needs_amount');
  }
  if (onlyHalves(words, run)) return refuse('ambiguous');
  const reading = readAmountKeys(words.slice(run.start, run.end + 1).map((word) => word.key));
  if (!reading.ok) return refuse(READING_REASONS[reading.reason] ?? 'not_understood');
  return slotFor(words, run, reading.value, taken);
}
