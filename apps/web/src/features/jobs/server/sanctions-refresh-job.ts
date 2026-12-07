import 'server-only';
import type { Db } from '@voxsol/db';
import type { EnvSource } from '@/features/auth/public-env';
import type { SanctionsListStore } from '@/features/screening/sanctions-list';
import type { Fetch } from '@/features/screening/server/download';
import { postgresSanctionsStore } from '@/features/screening/server/postgres-store';
import {
  refreshLogFields,
  refreshSanctionsList,
  type RefreshOutcome,
} from '@/features/screening/server/refresh';
import { getDb, type DbAccess } from '@/server/db';
import type { Job, JobFields, JobOutcome } from './job-handler';

export interface SanctionsRefreshDeps {
  readonly access: (env: EnvSource) => DbAccess;
  /** The clock, in milliseconds. Tests move it. */
  readonly now: () => number;
  readonly fetch?: Fetch;
  readonly store?: (db: Db) => SanctionsListStore;
}

const DEFAULTS: SanctionsRefreshDeps = { access: getDb, now: Date.now };

/**
 * Downloads OFAC's list and replaces the stored one if it passes every
 * check (features/screening/server/refresh.ts), storing its warnings with
 * it, then decides whether a person must be told (refreshAlert).
 */
export function sanctionsRefreshJob(deps: SanctionsRefreshDeps = DEFAULTS): Job {
  return {
    name: 'sanctions_refresh',
    routePath: '/api/jobs/sanctions-refresh/route',
    run: async (env) => {
      const access = deps.access(env);
      if (!access.ok) return { kind: 'not_configured', reason: access.reason };
      const store = (deps.store ?? postgresSanctionsStore)(access.db);
      const outcome = await refreshSanctionsList({ store, now: deps.now, fetch: deps.fetch });
      return refreshJobOutcome(outcome);
    },
  };
}

/**
 * Whether this run raises an alert:
 * - every run that kept the last good list: each one means the list wasn't
 *   refreshed while its 72 hours run out
 * - every new list with any warning: what a warning is about may differ
 *   from the last time (another mint, other keys), so a new list is never
 *   deduplicated
 * - an unchanged list with warnings, unless the store raised the very same
 *   warnings about it less than 7 days ago (`repeat`)
 * A list without warnings, or one superseded by a newer list, never alerts.
 */
export function refreshAlert(outcome: RefreshOutcome): boolean {
  if (outcome.status === 'kept_last_good') return true;
  if (outcome.status === 'superseded' || outcome.warnings.length === 0) return false;
  if (outcome.status === 'updated') return true;
  return outcome.memory !== 'repeat';
}

/** The run as the job handler reports it: an alert or done, with its fields. */
export function refreshJobOutcome(outcome: RefreshOutcome): JobOutcome {
  const log = refreshLogFields(outcome);
  const summary = refreshSummary(outcome);
  if (!refreshAlert(outcome)) return { kind: 'done', summary, log };
  return { kind: 'alert', reasons: alertReasons(outcome), status: 500, summary, log };
}

/** The route's answer: the outcome in fixed words and counts, never an address or a file header. */
function refreshSummary(outcome: RefreshOutcome): JobFields {
  if (outcome.status === 'kept_last_good') {
    return {
      status: outcome.status,
      problem: outcome.problem,
      lastGoodPublishedOn: outcome.lastGood?.publishedOn ?? null,
    };
  }
  if (outcome.status === 'superseded') {
    return { status: outcome.status, publishedOn: outcome.list.publishedOn };
  }
  return {
    status: outcome.status,
    publishedOn: outcome.list.publishedOn,
    solanaAddresses: outcome.list.solanaAddresses.length,
    keysRemoved: outcome.keysRemoved,
    warnings: outcome.warnings.join(','),
    memory: outcome.memory,
  };
}

function alertReasons(outcome: RefreshOutcome): string[] {
  if (outcome.status === 'kept_last_good') return ['kept_last_good', outcome.problem];
  if (outcome.status === 'superseded') return [];
  const warnings = [...outcome.warnings].sort().join(',');
  return [outcome.status, 'warnings', warnings, outcome.memory];
}
