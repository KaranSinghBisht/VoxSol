import 'server-only';
import { DbError, MAX_APP_LOG_BATCH, writeAppLogs, type Db, type NewAppLog } from '@voxsol/db';
import { containsAddressLike } from '@voxsol/intents/address';
import { after } from 'next/server';
import { describeError } from '@/observability/error-detail';
import type { LogLevel, LogValue } from '@/observability/server-log';
import { createLogBudget } from './app-log-budget';
import { getDb, type DbAccess } from './db';

/** One line of the server log: what observability/server-log.ts writes to the console. */
export interface AppLogLine {
  readonly level: LogLevel;
  readonly event: string;
  readonly fields: Readonly<Record<string, LogValue>>;
}

/**
 * Where a line about the sink itself goes: the console transport alone,
 * never the server log, so a write that fails can't log a line that is
 * written again, and fail again.
 */
export type ConsoleTransport = (
  level: LogLevel,
  event: string,
  fields: Readonly<Record<string, LogValue>>,
) => void;

export interface AppLogSinkDeps {
  readonly access: () => DbAccess;
  /** Runs `task` after the response is sent: Next.js's `after` in production. May throw outside a request. */
  readonly schedule: (task: () => Promise<void>) => void;
  readonly write: (db: Db, lines: readonly NewAppLog[]) => Promise<void>;
  /** True while `next build` runs, when nothing may reach the database. */
  readonly building: () => boolean;
  /** The clock, in milliseconds, for the per-minute budget. */
  readonly now: () => number;
}

/** Keeps one line, or does nothing. Never throws: a logger runs inside catch blocks. */
export type AppLogSink = (line: AppLogLine, onFailure: ConsoleTransport) => void;

/**
 * A sink that keeps server log lines in the database's app_logs table for
 * 180 days (Vercel's free plan keeps runtime logs for an hour):
 * - after the response is sent, so the request neither waits for the write
 *   nor fails with it; the lines of one request (and any others logged
 *   before the write starts) go in one statement
 * - at most 60 lines a minute per instance (app-log-budget.ts); the first
 *   line of the next minute is preceded by one `observability.app_log_dropped`
 *   line with the count
 * - never during a build, never without a configured database
 * Whatever goes wrong is reported on the console transport only.
 */
export function createAppLogSink(deps: AppLogSinkDeps): AppLogSink {
  const budget = createLogBudget();
  let pending: NewAppLog[] = [];
  let scheduled = false;

  const flush = async (db: Db, onFailure: ConsoleTransport): Promise<void> => {
    scheduled = false;
    while (pending.length > 0) {
      const lines = pending.splice(0, MAX_APP_LOG_BATCH);
      try {
        await deps.write(db, lines);
      } catch (error) {
        onFailure(
          'error',
          'observability.app_log_write_failed',
          failureFields(lines.length, error),
        );
      }
    }
  };

  const enqueue = (db: Db, lines: NewAppLog[], onFailure: ConsoleTransport): void => {
    pending.push(...lines);
    if (scheduled) return;
    try {
      deps.schedule(() => flush(db, onFailure));
      scheduled = true;
    } catch (error) {
      // Outside a request there is nothing to run the write after. The
      // console already has the lines; only their 180-day copies are lost.
      const lost = pending.length;
      pending = [];
      onFailure('warn', 'observability.app_log_skipped', failureFields(lost, error));
    }
  };

  return (line, onFailure) => {
    try {
      if (deps.building()) return;
      const access = deps.access();
      if (!access.ok) return;
      const answer = budget(deps.now());
      const lines = answer.droppedBefore > 0 ? [droppedLine(answer.droppedBefore, onFailure)] : [];
      if (answer.keep) lines.push(entryOf(line));
      if (lines.length > 0) enqueue(access.db, lines, onFailure);
    } catch (error) {
      onFailure('error', 'observability.app_log_skipped', failureFields(1, error));
    }
  };
}

/** The line that says how many were dropped, on the console now and in the database next. */
function droppedLine(dropped: number, onFailure: ConsoleTransport): NewAppLog {
  const fields = { dropped };
  onFailure('warn', 'observability.app_log_dropped', fields);
  return { level: 'warn', event: 'observability.app_log_dropped', fields };
}

function entryOf(line: AppLogLine): NewAppLog {
  return { level: line.level, event: line.event, fields: storableFields(line.fields) };
}

function failureFields(lines: number, error: unknown): Record<string, LogValue> {
  return {
    lines,
    dbError: error instanceof DbError ? error.code : null,
    failure: describeError(error),
  };
}

/**
 * `after` (next/server) is what Vercel's docs recommend on Next.js 15.1 and
 * later in place of `waitUntil` from @vercel/functions: on Vercel it keeps
 * the function alive, within the route's maxDuration, until the work
 * settles, and on `next start` it runs once the response is finished.
 */
const DEFAULT_DEPS: AppLogSinkDeps = {
  access: () => getDb(),
  schedule: (task) => {
    after(task);
  },
  write: writeAppLogs,
  building: () => process.env.NEXT_PHASE === 'phase-production-build',
  now: Date.now,
};

/** This server instance's sink: the server log hands it every line. */
export const keepInDatabase: AppLogSink = createAppLogSink(DEFAULT_DEPS);

/** What app_logs takes per field (packages/db, app-logs.ts). */
const MAX_FIELDS = 16;
const MAX_TEXT = 200;
const FIELD_NAME = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;
/** packages/db refuses text that looks like a JSON Web Token; the same pattern. */
const JWT_LIKE = /eyJ[A-Za-z0-9_-]{8,}/;
/** A lone surrogate: with the u flag, a valid pair is one code point and doesn't match. */
const LONE_SURROGATE = /\p{Cs}/u;
/** Stands in for a value the database would refuse, so the rest of the line is kept. */
export const WITHHELD = '[withheld]';

/**
 * The fields as app_logs accepts them, so one odd value doesn't cost the
 * whole line: at most 16 fields with plain names, text cut to 200
 * characters, and any text the database refuses (32 or more base58
 * characters in a row, as in an address or a hex ETag, or a token)
 * replaced by "[withheld]". Numbers that aren't finite become null.
 */
export function storableFields(
  fields: Readonly<Record<string, LogValue>>,
): Record<string, LogValue> {
  const entries = Object.entries(fields).filter(([name]) => FIELD_NAME.test(name));
  return Object.fromEntries(
    entries.slice(0, MAX_FIELDS).map(([name, value]) => [name, storableValue(value)]),
  );
}

function storableValue(value: LogValue): LogValue {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return value;
  const text = value.slice(0, MAX_TEXT);
  // Postgres stores neither a lone surrogate nor NUL.
  const unstorable = LONE_SURROGATE.test(text) || text.includes('\u0000');
  const refused = containsAddressLike(text) || JWT_LIKE.test(text) || unstorable;
  return refused ? WITHHELD : text;
}
