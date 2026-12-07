import 'server-only';
import { DbError, writeAppLog, type Db, type NewAppLog } from '@voxsol/db';
import { containsAddressLike } from '@voxsol/intents/address';
import { after } from 'next/server';
import { describeError } from '@/observability/error-detail';
import type { LogLevel, LogValue } from '@/observability/server-log';
import { getDb, type DbAccess } from './db';

/** One line of the server log: what observability/server-log.ts writes to the console. */
export interface AppLogLine {
  readonly level: LogLevel;
  readonly event: string;
  readonly fields: Readonly<Record<string, LogValue>>;
}

/**
 * Where a line about a failed write goes: the console transport alone,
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
  readonly write: (db: Db, line: NewAppLog) => Promise<void>;
  /** True while `next build` runs, when nothing may reach the database. */
  readonly building: () => boolean;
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
  write: writeAppLog,
  building: () => process.env.NEXT_PHASE === 'phase-production-build',
};

/**
 * Keeps one server log line in the database's app_logs table for 180 days
 * (Vercel's free plan keeps runtime logs for an hour), once the response it
 * belongs to has been sent, so the request neither waits for the write nor
 * fails with it. Does nothing without a configured database or during a
 * build. A failed write is reported on the console only (`onFailure`).
 */
export function keepInDatabase(
  line: AppLogLine,
  onFailure: ConsoleTransport,
  deps: AppLogSinkDeps = DEFAULT_DEPS,
): void {
  if (deps.building()) return;
  const access = deps.access();
  if (!access.ok) return;
  const entry: NewAppLog = {
    level: line.level,
    event: line.event,
    fields: storableFields(line.fields),
  };
  const task = async (): Promise<void> => {
    try {
      await deps.write(access.db, entry);
    } catch (error) {
      onFailure('error', 'observability.app_log_write_failed', failureFields(line, error));
    }
  };
  try {
    deps.schedule(task);
  } catch (error) {
    // Outside a request there is nothing to run the write after. The
    // console already has the line; only the 180-day copy is missing.
    onFailure('warn', 'observability.app_log_skipped', failureFields(line, error));
  }
}

function failureFields(line: AppLogLine, error: unknown): Record<string, LogValue> {
  return {
    event: line.event,
    dbError: error instanceof DbError ? error.code : null,
    failure: describeError(error),
  };
}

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
