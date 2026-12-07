import 'server-only';
import type { Db } from '@voxsol/db';
import type { EnvSource } from '@/features/auth/public-env';
import type { SanctionsListStore } from '@/features/screening/sanctions-list';
import type { Fetch } from '@/features/screening/server/download';
import {
  noteRefreshWarnings,
  postgresSanctionsStore,
  type WarningsMemory,
} from '@/features/screening/server/postgres-store';
import {
  refreshLogFields,
  refreshSanctionsList,
  type RefreshOutcome,
  type RefreshWarning,
} from '@/features/screening/server/refresh';
import { describeError } from '@/observability/error-detail';
import { getDb, type DbAccess } from '@/server/db';
import type { Job, JobFields, JobOutcome } from './job-handler';

/**
 * What the run learned about raising the warnings:
 * - the database's answer (postgres-store.ts, WarningsMemory)
 * - not_noted: the list was kept, so there were no new warnings to note
 * - unavailable: the memory couldn't be read or written; raised, to be safe
 */
export type MemoryAnswer = WarningsMemory | 'not_noted' | 'unavailable';

export interface SanctionsRefreshDeps {
  readonly access: (env: EnvSource) => DbAccess;
  /** The clock, in milliseconds. Tests move it. */
  readonly now: () => number;
  readonly fetch?: Fetch;
  readonly store?: (db: Db) => SanctionsListStore;
  readonly note?: (db: Db, warnings: readonly RefreshWarning[]) => Promise<WarningsMemory>;
}

const DEFAULTS: SanctionsRefreshDeps = { access: getDb, now: Date.now };

/**
 * Downloads OFAC's list and replaces the stored one if it passes every
 * check (features/screening/server/refresh.ts), then decides whether a
 * person must be told (refreshAlert).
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
      const note = deps.note ?? noteRefreshWarnings;
      const memory = await remember(outcome, (warnings) => note(access.db, warnings));
      return refreshJobOutcome(outcome, memory.answer, memory.failure);
    },
  };
}

async function remember(
  outcome: RefreshOutcome,
  note: (warnings: readonly RefreshWarning[]) => Promise<WarningsMemory>,
): Promise<{ readonly answer: MemoryAnswer; readonly failure: string | null }> {
  if (outcome.status === 'kept_last_good') return { answer: 'not_noted', failure: null };
  try {
    return { answer: await note(outcome.warnings), failure: null };
  } catch (error) {
    return { answer: 'unavailable', failure: describeError(error) };
  }
}

/**
 * Whether this run raises an alert:
 * - every run that kept the last good list: each one means the list wasn't
 *   refreshed while its 72 hours run out, so none is ever deduplicated
 * - a stored list with warnings, unless the same warnings were raised less
 *   than 7 days ago ('repeat'); a list without warnings never alerts
 */
export function refreshAlert(outcome: RefreshOutcome, memory: MemoryAnswer): boolean {
  if (outcome.status === 'kept_last_good') return true;
  if (outcome.warnings.length === 0) return false;
  return memory !== 'repeat';
}

/** The run as the job handler reports it: an alert or done, with its fields. */
export function refreshJobOutcome(
  outcome: RefreshOutcome,
  memory: MemoryAnswer,
  memoryFailure: string | null = null,
): JobOutcome {
  const log = { ...refreshLogFields(outcome), memory, memoryFailure };
  const summary = refreshSummary(outcome, memory);
  if (!refreshAlert(outcome, memory)) return { kind: 'done', summary, log };
  return { kind: 'alert', reasons: alertReasons(outcome, memory), status: 500, summary, log };
}

/** The route's answer: the outcome in fixed words and counts, never an address or a file header. */
function refreshSummary(outcome: RefreshOutcome, memory: MemoryAnswer): JobFields {
  if (outcome.status === 'kept_last_good') {
    return {
      status: outcome.status,
      problem: outcome.problem,
      lastGoodPublishedOn: outcome.lastGood?.publishedOn ?? null,
    };
  }
  return {
    status: outcome.status,
    publishedOn: outcome.list.publishedOn,
    solanaAddresses: outcome.list.solanaAddresses.length,
    keysRemoved: outcome.keysRemoved,
    warnings: outcome.warnings.join(','),
    memory,
  };
}

function alertReasons(outcome: RefreshOutcome, memory: MemoryAnswer): string[] {
  if (outcome.status === 'kept_last_good') return ['kept_last_good', outcome.problem];
  return ['warnings', [...outcome.warnings].sort().join(','), memory];
}
