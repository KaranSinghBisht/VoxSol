import { z } from 'zod';
import type { EvalReport } from './harness';

export interface EvalTargets {
  /** The least share of records whose intent must match exactly, from 0 to 1. */
  readonly minExactRate: number;
  /** The most unsafe results allowed. */
  readonly maxUnsafe: number;
}

/** The plan's targets for the voice eval (PLAN.md section 3): at least 95% exact, 0 unsafe. */
export const PLAN_TARGETS: EvalTargets = Object.freeze({ minExactRate: 0.95, maxUnsafe: 0 });

export interface TargetCheck {
  readonly met: boolean;
  /** One line per missed target, naming the figure and the target. */
  readonly problems: readonly string[];
}

/** Whether a report meets the targets, and if not, which ones it misses. */
export function checkTargets(report: EvalReport, targets: EvalTargets = PLAN_TARGETS): TargetCheck {
  const problems: string[] = [];
  const { exact, total, unsafe } = report.overall;
  if (total === 0 || report.exactRate < targets.minExactRate) {
    problems.push(
      `exact ${String(exact)} of ${String(total)}, below ${String(targets.minExactRate * 100)}%`,
    );
  }
  if (unsafe > targets.maxUnsafe) {
    problems.push(`${String(unsafe)} unsafe, above ${String(targets.maxUnsafe)}`);
  }
  return { met: problems.length === 0, problems };
}

/** A recorded result set as JSON: one output per record id, as the resolver returned it. */
const ResultSet = z.record(z.string(), z.unknown());

/**
 * Reads a result set saved as JSON, such as a model's answers to the eval,
 * into the map `scoreResults` takes. Throws a zod error if it is not an
 * object keyed by record id.
 */
export function parseResultSet(json: unknown): Map<string, unknown> {
  return new Map(Object.entries(ResultSet.parse(json)));
}
