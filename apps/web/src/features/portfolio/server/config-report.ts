import 'server-only';
import type { LogValue, ServerLog } from '@/observability/server-log';

/** While a configuration problem lasts, one server instance logs it again this often. */
export const CONFIG_REPORT_EVERY_MS = 10 * 60 * 1000;

/**
 * For each log, when each problem was last written to it. Keyed by the log
 * so that each logger keeps its own record: in production that is the one
 * server log, and in tests each test's own stand-in. A problem is an event
 * and a few fixed states, so there are only a handful of entries.
 */
const lastLogged = new WeakMap<ServerLog, Map<string, number>>();

/**
 * Logs `event` with `fields`, unless this server instance already logged the
 * same event with the same fields to the same log within `everyMs`. A
 * problem that lasts is still seen, without a line on every request; a
 * different problem (other fields) is logged at once.
 */
export function logAtMostEvery(
  everyMs: number,
  log: ServerLog,
  event: string,
  fields: Readonly<Record<string, LogValue>>,
  now: () => number = Date.now,
): void {
  let logged = lastLogged.get(log);
  if (logged === undefined) {
    logged = new Map();
    lastLogged.set(log, logged);
  }
  const problem = `${event} ${JSON.stringify(fields)}`;
  const at = now();
  const last = logged.get(problem);
  // A clock that stepped back can't say how long ago it was, so it logs again.
  if (last !== undefined && at >= last && at - last < everyMs) return;
  logged.set(problem, at);
  log(event, fields);
}

/**
 * Logs a configuration problem, such as a missing pricing key, at most once
 * every 10 minutes per server instance instead of on every request. The
 * configuration can't change while an instance runs, so a line per request
 * would only bury other errors, yet one line at a cold start could be gone
 * from a short log retention before anyone looks.
 */
export function reportConfigProblem(
  log: ServerLog,
  event: string,
  fields: Readonly<Record<string, LogValue>>,
  now: () => number = Date.now,
): void {
  logAtMostEvery(CONFIG_REPORT_EVERY_MS, log, event, fields, now);
}
