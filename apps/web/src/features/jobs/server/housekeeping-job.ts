import 'server-only';
import { pruneAppLogs, type Db, type Queryable } from '@voxsol/db';
import { z } from 'zod';
import type { EnvSource } from '@/features/auth/public-env';
import { getDb, type DbAccess } from '@/server/db';
import { failureOf, type Job, type JobOutcome } from './job-handler';

const ExpiredRow = z.object({ expired: z.string().regex(/^\d{1,18}$/) });

/**
 * Marks every user's pending proposals whose 10 minutes are up as expired,
 * by the database's clock (migration 0009), and returns how many.
 * @voxsol/db's expireOverdueProposals does the same for one user; this is
 * the same rule for all of them in one statement.
 */
export async function expireAllOverdueProposals(db: Queryable): Promise<number> {
  const rows = await db`select voxsol.expire_all_overdue_proposals() as expired`;
  return Number(ExpiredRow.parse(rows[0]).expired);
}

export interface HousekeepingDeps {
  readonly access: (env: EnvSource) => DbAccess;
  readonly expire: (db: Db) => Promise<number>;
  readonly prune: (db: Db) => Promise<number>;
}

const DEFAULTS: HousekeepingDeps = {
  access: getDb,
  expire: expireAllOverdueProposals,
  prune: pruneAppLogs,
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
 * Expires overdue proposals and deletes app logs past 180 days. Each step
 * runs even if the other failed, and both are safe to repeat: a second run
 * finds nothing left to do.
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
      return housekeepingOutcome(expired, pruned);
    },
  };
}

/** Done when both steps ran; an alert naming each step that failed. */
export function housekeepingOutcome(expired: Step, pruned: Step): JobOutcome {
  const summary = {
    expiredProposals: expired.ok ? expired.count : null,
    prunedLogs: pruned.ok ? pruned.count : null,
  };
  const log = {
    ...summary,
    expireFailure: expired.ok ? null : expired.failure,
    pruneFailure: pruned.ok ? null : pruned.failure,
  };
  if (expired.ok && pruned.ok) return { kind: 'done', summary, log };
  const failures = [expired, pruned].filter((result) => !result.ok);
  const reasons = [
    ...(expired.ok ? [] : ['expire_failed', expired.failure]),
    ...(pruned.ok ? [] : ['prune_failed', pruned.failure]),
  ];
  const status = failures.every((result) => result.outage) ? 503 : 500;
  return { kind: 'alert', reasons, status, summary, log };
}
