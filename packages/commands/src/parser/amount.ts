import type { Amount, TokenSymbol, UnknownReason } from '@voxsol/intents';
import { FRACTIONS } from '../numbers/lexicon';
import { readAmountKeys } from '../numbers/read-amount';
import { is, type Word } from './roles';

/** The amount a command names, and the token it is tied to, if any. */
export interface AmountSlot {
  readonly amount: Amount;
  /**
   * For a token amount ("0.5 SOL"), the token counted. For rupees or dollars,
   * a token tied to them ("500 rupaye ka SOL"), or null.
   */
  readonly asset: TokenSymbol | null;
  /** Where the amount's words start, so a trade can look at what comes before. */
  readonly start: number;
}

export type AmountResult =
  | { readonly ok: true; readonly slot: AmountSlot }
  | { readonly ok: false; readonly reason: UnknownReason };

const refuse = (reason: UnknownReason): AmountResult => ({ ok: false, reason });

interface Run {
  readonly start: number;
  readonly end: number;
}

/** Maximal runs of amount words, skipping the words in `skip` (a matched contact's name). */
function amountRuns(words: readonly Word[], skip: ReadonlySet<number>): Run[] {
  const runs: Run[] = [];
  for (const word of words) {
    if (!is(word, 'amount') || skip.has(word.index)) continue;
    const last = runs.at(-1);
    if (last?.end === word.index - 1)
      runs[runs.length - 1] = { start: last.start, end: word.index };
    else runs.push({ start: word.index, end: word.index });
  }
  return runs;
}

/** The first word from `at`, stepping by `step`, that is not one of the punctuation marks `skip`. */
function wordNear(
  words: readonly Word[],
  at: number,
  step: 1 | -1,
  skip: (word: Word) => boolean,
): Word | undefined {
  let word = words[at];
  while (word !== undefined && is(word, 'punct') && skip(word)) word = words[word.index + step];
  return word;
}

const anyMark = (): boolean => true;
/** "Rs. 1,200": the full stop of an abbreviation, between a currency and its amount. */
const fullStop = (word: Word): boolean => word.key === '.';

/**
 * Drops an amount the user took back: in "50 nahi, 15" the 50 is followed by
 * "nahi"; in "not 50, 15" it follows "not". Only when another amount remains.
 */
function withoutCorrections(words: readonly Word[], runs: readonly Run[]): Run[] {
  if (runs.length < 2) return [...runs];
  const takenBack = (run: Run): boolean =>
    is(wordNear(words, run.end + 1, 1, anyMark), 'neg') || words[run.start - 1]?.key === 'not';
  const kept = runs.filter((run) => !takenBack(run));
  return kept.length > 0 ? kept : [...runs];
}

/**
 * "mera aadha SOL", "half of my USDC": a share of a holding, which the
 * intent cannot carry, unlike "aadha SOL" (half a SOL).
 */
function isShareOfHolding(words: readonly Word[], run: Run): boolean {
  const onlyFractions = words
    .slice(run.start, run.end + 1)
    .every((word) => FRACTIONS.has(word.key) || word.key === 'a');
  if (!onlyFractions) return false;
  const after = words[run.end + 1];
  const ofMine = after?.key === 'of' && is(words[run.end + 2], 'possessive');
  return is(words[run.start - 1], 'possessive') || ofMine;
}

/** A word in a token's place that names an unknown token: listed, in capitals, or before "coin". */
function namesOtherToken(words: readonly Word[], word: Word | undefined): boolean {
  if (word === undefined) return false;
  if (is(word, 'other_asset')) return true;
  if (!is(word, 'word')) return false;
  return /^[A-Z]{2,8}$/.test(word.raw) || is(words[word.index + 1], 'coin');
}

/** A token tied to a rupee or dollar amount by "ka", "ke", "of" or "worth of": "500 rupaye ka SOL". */
function tiedToken(words: readonly Word[], at: number): TokenSymbol | null | 'other' {
  const marker = words[at];
  if (!is(marker, 'marker') || marker.role.which !== 'ka') return null;
  const next = words[at + 1];
  if (is(next, 'asset')) return next.role.symbol;
  return namesOtherToken(words, next) ? 'other' : null;
}

function unitFor(words: readonly Word[], run: Run, value: string): AmountResult {
  const after = words[run.end + 1];
  const before = wordNear(words, run.start - 1, -1, fullStop);
  const fiat = is(after, 'fiat') ? after : is(before, 'fiat') ? before : undefined;
  if (fiat !== undefined) {
    const tiedAt = fiat === after ? run.end + 2 : run.end + 1;
    const asset = tiedToken(words, tiedAt);
    if (asset === 'other') return refuse('unknown_token');
    return { ok: true, slot: { amount: { value, unit: fiat.role.unit }, asset, start: run.start } };
  }
  if (is(after, 'asset')) {
    const amount: Amount = { value, unit: 'token' };
    return { ok: true, slot: { amount, asset: after.role.symbol, start: run.start } };
  }
  // A number with nothing after it to say what it counts: rupees, USDC or SOL are thousands apart.
  return refuse(namesOtherToken(words, after) ? 'unknown_token' : 'ambiguous');
}

const READING_REASONS: Readonly<Record<string, UnknownReason>> = {
  ambiguous: 'ambiguous',
  zero: 'needs_amount',
};

/**
 * Finds the one amount a command names and what it counts. Refuses with
 * `needs_amount` when there is none (or it is "all", "some", or a share of a
 * holding), `ambiguous` when there are two, when the number has two
 * readings, or when nothing says whether it is rupees, dollars or which
 * token, and `unknown_token` when it counts a token outside the beta.
 */
export function findAmount(words: readonly Word[], skip: ReadonlySet<number>): AmountResult {
  if (words.some((word) => is(word, 'all') || is(word, 'vague'))) return refuse('needs_amount');
  const runs = withoutCorrections(words, amountRuns(words, skip));
  const [run, ...others] = runs;
  if (run === undefined) return refuse('needs_amount');
  if (others.length > 0) return refuse('ambiguous');
  if (isShareOfHolding(words, run)) return refuse('needs_amount');
  const reading = readAmountKeys(words.slice(run.start, run.end + 1).map((word) => word.key));
  if (!reading.ok) return refuse(READING_REASONS[reading.reason] ?? 'not_understood');
  return unitFor(words, run, reading.value);
}
