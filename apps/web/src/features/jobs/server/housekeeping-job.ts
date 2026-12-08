import 'server-only';
import {
  expireAllOverdueProposals,
  pruneAppLogs,
  pruneIdempotencyKeys,
  pruneOAuth,
  type Db,
} from '@voxsol/db';
import type { EnvSource } from '@/features/auth/public-env';
import { getDb, type DbAccess } from '@/server/db';
import { failureOf, type Job, type JobOutcome } from './job-handler';
import { settleSends } from './settle-sends';
import { settleSwaps } from './settle-swaps';

/** Every step is a @voxsol/db function: they throw DbError only, so an outage is a 503. */
export interface HousekeepingDeps {
  readonly access: (env: EnvSource) => DbAccess;
  readonly expire: (db: Db) => Promise<number>;
  readonly prune: (db: Db) => Promise<number>;
  /** Deletes idempotency keys older than a day (the route kit keeps a write's answer that long). */
  readonly pruneKeys: (db: Db) => Promise<number>;
  /** Deletes the Claude connection's dead rows (requests, grants, codes, tokens; migration 0013). */
  readonly pruneOAuth: (db: Db) => Promise<number>;
  /** Settles submitted sends nobody is following (settle-sends.ts); how many it settled. */
  readonly settle: (db: Db, env: EnvSource) => Promise<number>;
  /** Settles submitted swaps nobody is following (settle-swaps.ts); how many it settled. */
  readonly settleSwaps: (db: Db, env: EnvSource) => Promise<number>;
}

const DEFAULTS: HousekeepingDeps = {
  access: getDb,
  expire: expireAllOverdueProposals,
  prune: pruneAppLogs,
  pruneKeys: pruneIdempotencyKeys,
  pruneOAuth,
  settle: (db, env) => settleSends(db, env),
  settleSwaps: (db, env) => settleSwaps(db, env),
};

/** One step's result: a count, or why it failed, in fixed words. */
export type Step =
  | { readonly ok: true; readonly count: number }
  | { readonly ok: false; readonly failure: string; readonly outage: boolean };

async function step(work: () => Promise<number>): Promise<Step> {
  try {
    return { ok: true, count: await work() };
  } catch (error) {
    const { failure, outage } = failureOf(error);
    return { ok: false, failure, outage };
  }
}

/** The five steps' results. */
export interface HousekeepingSteps {
  readonly expired: Step;
  readonly pruned: Step;
  readonly prunedKeys: Step;
  readonly prunedOAuth: Step;
  readonly settled: Step;
  readonly settledSwaps: Step;
}

/**
 * Expires overdue proposals, deletes app logs past 180 days, idempotency
 * keys past a day and the Claude connection's dead rows, and settles
 * submitted sends and swaps the chain has decided. Each
 * step runs even if another failed, and all are safe to repeat: a second
 * run finds nothing left to do.
 */
export function housekeepingJob(deps: HousekeepingDeps = DEFAULTS): Job {
  return {
    name: 'housekeeping',
    routePath: '/api/jobs/housekeeping/route',
    run: async (env) => {
      const access = deps.access(env);
      if (!access.ok) return { kind: 'not_configured', reason: access.reason };
      const expired = await step(() => deps.expire(access.db));
      const pruned = await step(() => deps.prune(access.db));
      const prunedKeys = await step(() => deps.pruneKeys(access.db));
      const prunedOAuth = await step(() => deps.pruneOAuth(access.db));
      const settled = await step(() => deps.settle(access.db, env));
      const settledSwaps = await step(() => deps.settleSwaps(access.db, env));
      return housekeepingOutcome({
        expired,
        pruned,
        prunedKeys,
        prunedOAuth,
        settled,
        settledSwaps,
      });
    },
  };
}

/** Each step's name in the summary and the log, and the reason an alert gives for it. */
const STEPS = [
  { step: 'expired', count: 'expiredProposals', failure: 'expireFailure', reason: 'expire_failed' },
  { step: 'pruned', count: 'prunedLogs', failure: 'pruneFailure', reason: 'prune_failed' },
  {
    step: 'prunedKeys',
    count: 'prunedIdempotencyKeys',
    failure: 'pruneKeysFailure',
    reason: 'prune_keys_failed',
  },
  {
    step: 'prunedOAuth',
    count: 'prunedOAuthRows',
    failure: 'pruneOAuthFailure',
    reason: 'prune_oauth_failed',
  },
  { step: 'settled', count: 'settledSends', failure: 'settleFailure', reason: 'settle_failed' },
  {
    step: 'settledSwaps',
    count: 'settledSwaps',
    failure: 'settleSwapsFailure',
    reason: 'settle_swaps_failed',
  },
] as const;

/** Done when every step ran; an alert naming each step that failed. */
export function housekeepingOutcome(steps: HousekeepingSteps): JobOutcome {
  const summary = Object.fromEntries(
    STEPS.map((each) => {
      const result = steps[each.step];
      return [each.count, result.ok ? result.count : null];
    }),
  );
  const failures = Object.fromEntries(
    STEPS.map((each) => {
      const result = steps[each.step];
      return [each.failure, result.ok ? null : result.failure];
    }),
  );
  const failed = STEPS.flatMap((each) => {
    const result = steps[each.step];
    return result.ok ? [] : [{ reason: each.reason, result }];
  });
  const log = { ...summary, ...failures };
  if (failed.length === 0) return { kind: 'done', summary, log };
  const reasons = failed.flatMap(({ reason, result }) => [reason, result.failure]);
  const status = failed.every(({ result }) => result.outage) ? 503 : 500;
  return { kind: 'alert', reasons, status, summary, log };
}
