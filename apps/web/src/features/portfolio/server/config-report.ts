import 'server-only';
import type { LogValue, ServerLog } from '@/observability/server-log';

/** While a configuration problem lasts, one server instance logs it again this often. */
export const CONFIG_REPORT_EVERY_MS = 10 * 60 * 1000;

/**
 * For each log, when each problem was last written to it. Keyed by the log
 * so that each logger keeps its own record: in production that is the one
 * server log, and in tests each test's own stand-in. A problem is an event
 * and a few fixed key states, so there are only a handful of entries.
 */
const lastReported = new WeakMap<ServerLog, Map<string, number>>();

/**
 * Logs a configuration problem, such as a missing pricing key, at most once
 * every 10 minutes per server instance instead of on every request. The
 * configuration can't change while an instance runs, so a line per request
 * would only bury other errors, yet one line at a cold start could be gone
 * from a short log retention before anyone looks. A different problem
 * (other fields) is logged at once.
 */
export function reportConfigProblem(
  log: ServerLog,
  event: string,
  fields: Readonly<Record<string, LogValue>>,
  now: () => number = Date.now,
): void {
  let reported = lastReported.get(log);
  if (reported === undefined) {
    reported = new Map();
    lastReported.set(log, reported);
  }
  const problem = `${event} ${JSON.stringify(fields)}`;
  const at = now();
  const last = reported.get(problem);
  // A clock that stepped back can't say how long ago it was, so it logs again.
  if (last !== undefined && at >= last && at - last < CONFIG_REPORT_EVERY_MS) return;
  reported.set(problem, at);
  log(event, fields);
}
