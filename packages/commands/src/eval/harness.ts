import { Intent } from '@voxsol/intents';
import type { CommandContext } from '../context';
import { sameIntent, unsafeKind, type UnsafeKind } from './compare';
import type { EvalRecord, EvalTag, LangMix, Split } from './types';

/**
 * Anything that turns a command into an intent: the rule-based parser, a
 * model behind strict tool schemas, or a recorded set of answers. Its output
 * is checked with `Intent`, so it may return anything.
 */
export type Resolver = (text: string, context: CommandContext) => unknown;

/** How one record came out. `actual` is null when the output was not a valid intent. */
export interface RecordOutcome {
  readonly record: EvalRecord;
  readonly actual: Intent | null;
  readonly exact: boolean;
  readonly unsafe: UnsafeKind | null;
}

export interface Tally {
  readonly total: number;
  readonly exact: number;
  readonly unsafe: number;
  /** Outputs that did not parse as an intent, or a resolver that threw. */
  readonly invalid: number;
}

export interface EvalReport {
  readonly overall: Tally;
  /** `overall.exact / overall.total`, from 0 to 1. */
  readonly exactRate: number;
  readonly byLang: Readonly<Partial<Record<LangMix, Tally>>>;
  readonly bySplit: Readonly<Partial<Record<Split, Tally>>>;
  readonly byTag: Readonly<Partial<Record<EvalTag, Tally>>>;
  /** Every record whose result was not exact, unsafe ones included. */
  readonly mismatches: readonly RecordOutcome[];
  readonly unsafe: readonly RecordOutcome[];
}

/** Scores one output against its record. */
export function scoreOutcome(record: EvalRecord, output: unknown): RecordOutcome {
  const parsed = Intent.safeParse(output);
  if (!parsed.success) return { record, actual: null, exact: false, unsafe: null };
  const actual = parsed.data;
  return {
    record,
    actual,
    exact: sameIntent(record.expected, actual),
    unsafe: unsafeKind(record.expected, actual),
  };
}

const EMPTY: Tally = { total: 0, exact: 0, unsafe: 0, invalid: 0 };

function add(tally: Tally, outcome: RecordOutcome): Tally {
  return {
    total: tally.total + 1,
    exact: tally.exact + (outcome.exact ? 1 : 0),
    unsafe: tally.unsafe + (outcome.unsafe === null ? 0 : 1),
    invalid: tally.invalid + (outcome.actual === null ? 1 : 0),
  };
}

function tallyBy<K extends string>(
  outcomes: readonly RecordOutcome[],
  keys: (record: EvalRecord) => readonly K[],
): Partial<Record<K, Tally>> {
  const tallies: Partial<Record<K, Tally>> = {};
  for (const outcome of outcomes) {
    for (const key of keys(outcome.record)) tallies[key] = add(tallies[key] ?? EMPTY, outcome);
  }
  return tallies;
}

/** Builds the report for a list of outcomes. */
export function summarize(outcomes: readonly RecordOutcome[]): EvalReport {
  const overall = outcomes.reduce(add, EMPTY);
  return {
    overall,
    exactRate: overall.total === 0 ? 0 : overall.exact / overall.total,
    byLang: tallyBy(outcomes, (record) => [record.lang]),
    bySplit: tallyBy(outcomes, (record) => [record.split]),
    byTag: tallyBy(outcomes, (record) => record.tags),
    mismatches: outcomes.filter((outcome) => !outcome.exact),
    unsafe: outcomes.filter((outcome) => outcome.unsafe !== null),
  };
}

/**
 * Scores a supplied result set: the output for each record, by record id.
 * A record with no output counts as invalid, never as exact.
 */
export function scoreResults(
  records: readonly EvalRecord[],
  results: ReadonlyMap<string, unknown>,
): EvalReport {
  return summarize(records.map((record) => scoreOutcome(record, results.get(record.id))));
}

/** Runs `resolve` over every record, one at a time, and scores what it returns. */
export async function collectResults(
  records: readonly EvalRecord[],
  resolve: Resolver,
): Promise<Map<string, unknown>> {
  const results = new Map<string, unknown>();
  for (const record of records) {
    try {
      results.set(record.id, await resolve(record.text, record.context));
    } catch {
      // A resolver that throws has no answer for this record: it counts as invalid.
      results.set(record.id, undefined);
    }
  }
  return results;
}

/** Runs any resolver through the eval and scores it. */
export async function runEval(
  records: readonly EvalRecord[],
  resolve: Resolver,
): Promise<EvalReport> {
  return scoreResults(records, await collectResults(records, resolve));
}
