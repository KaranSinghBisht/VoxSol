import 'server-only';
import {
  eraseDueUsers,
  expireAllAgentRequests,
  expireAllOverdueProposals,
  pruneAgentRequests,
  pruneAppLogs,
  pruneIdempotencyKeys,
  pruneOAuth,
  type Db,
  type ErasedBatch,
} from '@voxsol/db';
import type { EnvSource } from '@/features/auth/public-env';
import { getDb, type DbAccess } from '@/server/db';
import { failureOf, type Job, type JobOutcome } from './job-handler';
import { settleAllClaims } from '@/features/allowance/server/settle-claims';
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
  /** Proves or releases allowance claims nobody is following. */
  readonly settleClaims: (db: Db, env: EnvSource) => Promise<number>;
  /** Marks overdue asks expired (migration 0016). */
  readonly expireAgentRequests: (db: Db) => Promise<number>;
  /** Deletes decided asks older than 30 days. */
  readonly pruneAgentRequests: (db: Db) => Promise<number>;
  /** Erases accounts that asked at least 7 days ago (eraseInBatches). Counts only: no user id. */
  readonly eraseDue: (db: Db) => Promise<ErasedBatch>;
}

/** Accounts per call: one call is one statement, well inside the app role's 5-second limit. */
export const ERASE_BATCH = 10;
/** Calls per run. Anyone left waits until the next day. */
export const ERASE_CALLS = 10;

/**
 * Erases due accounts ERASE_BATCH at a time, until a call erases nobody or
 * ERASE_CALLS calls have run. A short call is not the end: erase_due_users
 * stops after a second (0019), so a short call can leave due accounts
 * behind it, and the next call finds them. A failed
 * account stays first in line, so the next call would only fail on it
 * again: failed is the most any one call saw, not every attempt. Overdue is
 * as the last call saw it.
 */
export async function eraseInBatches(
  db: Db,
  erase: (db: Db, most: number) => Promise<ErasedBatch> = eraseDueUsers,
): Promise<ErasedBatch> {
  let erased = 0;
  let failed = 0;
  let overdue = 0;
  for (let call = 0; call < ERASE_CALLS; call += 1) {
    const batch = await erase(db, ERASE_BATCH);
    erased += batch.erased;
    failed = Math.max(failed, batch.failed);
    overdue = batch.overdue;
    if (batch.erased === 0) break;
  }
  return { erased, failed, overdue };
}

const DEFAULTS: HousekeepingDeps = {
  access: getDb,
  expire: expireAllOverdueProposals,
  prune: pruneAppLogs,
  pruneKeys: pruneIdempotencyKeys,
  pruneOAuth,
  settle: (db, env) => settleSends(db, env),
  settleSwaps: (db, env) => settleSwaps(db, env),
  settleClaims: (db, env) => settleAllClaims(db, env),
  expireAgentRequests: expireAllAgentRequests,
  pruneAgentRequests,
  eraseDue: (db) => eraseInBatches(db),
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

/**
 * Erasure as two steps: how many were erased, and whether any account is
 * stuck (an erasure failed, or an ask is more than 8 days old). A stuck one
 * is an alert, in counts only.
 */
async function eraseSteps(
  work: () => Promise<ErasedBatch>,
): Promise<{ readonly erased: Step; readonly stuck: Step }> {
  try {
    const { erased, failed, overdue } = await work();
    const stuck: Step =
      failed + overdue === 0
        ? { ok: true, count: 0 }
        : {
            ok: false,
            failure: `failed ${String(failed)}, overdue ${String(overdue)}`,
            outage: false,
          };
    return { erased: { ok: true, count: erased }, stuck };
  } catch (error) {
    const { failure, outage } = failureOf(error);
    return { erased: { ok: false, failure, outage }, stuck: { ok: true, count: 0 } };
  }
}

/** Each step's result. */
export interface HousekeepingSteps {
  readonly expired: Step;
  readonly pruned: Step;
  readonly prunedKeys: Step;
  readonly prunedOAuth: Step;
  readonly settled: Step;
  readonly settledSwaps: Step;
  readonly settledClaims: Step;
  readonly expiredAgentRequests: Step;
  readonly prunedAgentRequests: Step;
  readonly erased: Step;
  readonly stuck: Step;
}

/**
 * Expires overdue proposals, deletes app logs past 180 days, idempotency
 * keys past a day and the Claude connection's dead rows, then erases
 * accounts that asked at least 7 days ago, then settles submitted sends,
 * swaps, and claims. Erasure is a promise to the person, so it runs before
 * the settles, which come back the next day. A settle that never answers
 * must not hold erasure back. Each step runs even if another failed, and
 * all are safe to repeat: a second run finds nothing left to do.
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
      const { erased, stuck } = await eraseSteps(() => deps.eraseDue(access.db));
      const settled = await step(() => deps.settle(access.db, env));
      const settledSwaps = await step(() => deps.settleSwaps(access.db, env));
      const settledClaims = await step(() => deps.settleClaims(access.db, env));
      const expiredAgentRequests = await step(() => deps.expireAgentRequests(access.db));
      const prunedAgentRequests = await step(() => deps.pruneAgentRequests(access.db));
      return housekeepingOutcome({
        expired,
        pruned,
        prunedKeys,
        prunedOAuth,
        settled,
        settledSwaps,
        settledClaims,
        expiredAgentRequests,
        prunedAgentRequests,
        erased,
        stuck,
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
  {
    step: 'settledClaims',
    count: 'settledClaims',
    failure: 'settleClaimsFailure',
    reason: 'settle_claims_failed',
  },
  {
    step: 'expiredAgentRequests',
    count: 'expiredAgentRequests',
    failure: 'expireAgentRequestsFailure',
    reason: 'expire_agent_requests_failed',
  },
  {
    step: 'prunedAgentRequests',
    count: 'prunedAgentRequests',
    failure: 'pruneAgentRequestsFailure',
    reason: 'prune_agent_requests_failed',
  },
  { step: 'erased', count: 'erasedAccounts', failure: 'eraseFailure', reason: 'erase_failed' },
  { step: 'stuck', count: 'stuckAccounts', failure: 'stuckFailure', reason: 'erasure_stuck' },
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
