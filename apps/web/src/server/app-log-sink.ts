import 'server-only';
import {
  DbError,
  MAX_APP_LOG_BATCH,
  MAX_APP_LOG_BYTES,
  MAX_APP_LOG_FIELDS,
  writeAppLogs,
  type Db,
  type NewAppLog,
} from '@voxsol/db';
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
 * Lines waiting for a flush: two minutes of budget. Past it the oldest go,
 * counted in the next `observability.app_log_dropped` line, so flushes that
 * never run (a request killed at its time limit) can't grow it further.
 */
export const MAX_PENDING_LINES = 120;

/** What one instance's sink holds between flushes. */
interface Queue {
  pending: NewAppLog[];
  /** Lines dropped from the front of `pending`, not yet reported. */
  overflow: number;
}

/**
 * A sink that keeps server log lines in the database's app_logs table for
 * 180 days (Vercel's free plan keeps runtime logs for an hour):
 * - after the response is sent, so the request neither waits for the write
 *   nor fails with it. Every call that queues a line schedules a flush, and
 *   a flush takes whatever is queued, so a flush that never runs only delays
 *   its lines to the next one; a flush that finds nothing does nothing
 * - at most 60 lines a minute per instance (app-log-budget.ts) and 120
 *   waiting; the first line of the next minute is preceded by one
 *   `observability.app_log_dropped` line with the count
 * - never during a build, never without a configured database
 * Whatever goes wrong is reported on the console transport only.
 */
export function createAppLogSink(deps: AppLogSinkDeps): AppLogSink {
  const budget = createLogBudget();
  const queue: Queue = { pending: [], overflow: 0 };
  return (line, onFailure) => {
    try {
      if (deps.building()) return;
      const access = deps.access();
      if (!access.ok) return;
      const answer = budget(deps.now());
      const dropped = answer.newWindow ? answer.droppedBefore + takeOverflow(queue) : 0;
      const lines = dropped > 0 ? [droppedLine(dropped, onFailure)] : [];
      if (answer.keep) lines.push(entryOf(line));
      if (lines.length === 0) return;
      enqueue(queue, lines);
      scheduleFlush(deps, queue, access.db, onFailure);
    } catch (error) {
      onFailure('error', 'observability.app_log_skipped', failureFields(1, error));
    }
  };
}

function takeOverflow(queue: Queue): number {
  const overflow = queue.overflow;
  queue.overflow = 0;
  return overflow;
}

function enqueue(queue: Queue, lines: readonly NewAppLog[]): void {
  queue.pending.push(...lines);
  const excess = queue.pending.length - MAX_PENDING_LINES;
  if (excess > 0) {
    queue.pending.splice(0, excess);
    queue.overflow += excess;
  }
}

function scheduleFlush(
  deps: AppLogSinkDeps,
  queue: Queue,
  db: Db,
  onFailure: ConsoleTransport,
): void {
  try {
    deps.schedule(() => flush(deps, queue, db, onFailure));
  } catch {
    // Outside a request there is nothing to run a flush after. The lines
    // wait for the next request's flush; the queue's cap bounds the wait.
  }
}

/** Writes everything queued, a batch at a time. Two flushes at once never take the same line. */
async function flush(
  deps: AppLogSinkDeps,
  queue: Queue,
  db: Db,
  onFailure: ConsoleTransport,
): Promise<void> {
  while (queue.pending.length > 0) {
    await writeLines(deps, db, queue.pending.splice(0, MAX_APP_LOG_BATCH), onFailure);
  }
}

/**
 * One statement for the batch. When the database refuses it for one bad
 * line (invalid_input), each line is written on its own, so a bad line
 * costs only itself, never the batch or a dropped-lines notice in it.
 */
async function writeLines(
  deps: AppLogSinkDeps,
  db: Db,
  lines: readonly NewAppLog[],
  onFailure: ConsoleTransport,
): Promise<void> {
  try {
    await deps.write(db, lines);
    return;
  } catch (error) {
    const oneBadLine = error instanceof DbError && error.code === 'invalid_input';
    if (!oneBadLine || lines.length === 1) {
      onFailure('error', 'observability.app_log_write_failed', failureFields(lines.length, error));
      return;
    }
  }
  // One at a time: the pool's 3 connections are shared with requests.
  let refused = 0;
  let reason: unknown = null;
  for (const line of lines) {
    try {
      await deps.write(db, [line]);
    } catch (error) {
      refused += 1;
      reason = error;
    }
  }
  if (refused > 0) {
    onFailure('error', 'observability.app_log_write_failed', failureFields(refused, reason));
  }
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
const MAX_TEXT = 200;
const FIELD_NAME = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;
/** packages/db refuses text that looks like a JSON Web Token; the same pattern. */
const JWT_LIKE = /eyJ[A-Za-z0-9_-]{8,}/;
/** A lone surrogate: with the u flag, a valid pair is one code point and doesn't match. */
const LONE_SURROGATE = /\p{Cs}/u;
/** Stands in for a value the database would refuse, so the rest of the line is kept. */
export const WITHHELD = '[withheld]';
/** Says how many of a line's fields were left out. */
const LEFT_OUT = 'fieldsLeftOut';

/**
 * The fields as app_logs accepts them, so one odd value doesn't cost the
 * whole line: plain names, text cut to 200 characters, and any text the
 * database refuses (32 or more base58 characters in a row, as in an address
 * or a hex ETag, or a token) replaced by "[withheld]". Numbers that aren't
 * finite become null. A field with an odd name, or past what one line may
 * carry in number or in bytes, is left out and counted in `fieldsLeftOut`.
 */
export function storableFields(
  fields: Readonly<Record<string, LogValue>>,
): Record<string, LogValue> {
  const all = Object.entries(fields).map(([name, value]) => [name, storableValue(value)] as const);
  const whole = keepWithin(all, MAX_APP_LOG_FIELDS, MAX_APP_LOG_BYTES);
  if (whole.length === all.length) return Object.fromEntries(whole);
  // Not all of them fit: keep room to say so.
  const room = bytesOf(LEFT_OUT, all.length);
  const kept = keepWithin(all, MAX_APP_LOG_FIELDS - 1, MAX_APP_LOG_BYTES - room);
  return { ...Object.fromEntries(kept), [LEFT_OUT]: all.length - kept.length };
}

type Field = readonly [name: string, value: LogValue];

/** The fields with a plain name, in order, as long as they fit. */
function keepWithin(fields: readonly Field[], most: number, bytes: number): readonly Field[] {
  const kept: Field[] = [];
  let used = 0;
  for (const [name, value] of fields) {
    const size = bytesOf(name, value);
    if (!FIELD_NAME.test(name) || kept.length >= most || used + size > bytes) continue;
    kept.push([name, value]);
    used += size;
  }
  return kept;
}

/** What one field takes in the table's own text of a line: `"name": value` and `, ` (or the braces). */
function bytesOf(name: string, value: LogValue): number {
  return Buffer.byteLength(`${JSON.stringify(name)}: ${JSON.stringify(value)}, `);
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
