import 'server-only';
import { createRequestBudget } from '@/security/request-budget';
import type { ServerErrorContext } from './report-server-error';

/**
 * Whether one more server error may go to Sentry. Server errors skip the
 * tunnel and its budgets, so an error that repeats on every request (a bad
 * deployment, a provider returning nonsense) would otherwise send one
 * report per request until the month's quota is gone.
 */
export type ServerReportBudget = (error: unknown, context: ServerErrorContext) => boolean;

/** Each server instance: 30 reports an hour. */
const PER_HOUR = 30;
/** The same error from the same route is sent once in this window. */
const REPEAT_WINDOW_MS = 60_000;
/** Recent errors remembered at once; older ones are forgotten first. */
const MAX_REMEMBERED = 200;

/** What makes two errors the same: class, message and where. Held in memory only, never sent or logged. */
function fingerprint(error: unknown, context: ServerErrorContext): string {
  const { name, message } = error instanceof Error ? error : { name: typeof error, message: '' };
  return [name, message.slice(0, 200), context.routeType, context.routePath].join('\n');
}

/** The budget, in this instance's memory, with the clock injectable for tests. */
export function createServerReportBudget(now: () => number = () => Date.now()): ServerReportBudget {
  const hourly = createRequestBudget({ burst: PER_HOUR, perMinute: PER_HOUR / 60, now });
  const lastSent = new Map<string, number>();
  return (error, context) => {
    const at = now();
    const key = fingerprint(error, context);
    const last = lastSent.get(key);
    if (last !== undefined && at - last < REPEAT_WINDOW_MS) return false;
    if (!hourly('instance').ok) return false;
    lastSent.delete(key);
    lastSent.set(key, at);
    for (const old of lastSent.keys()) {
      if (lastSent.size <= MAX_REMEMBERED) break;
      lastSent.delete(old);
    }
    return true;
  };
}
