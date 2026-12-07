import 'server-only';
import { DbError, type DbErrorCode } from '@voxsol/db';
import { describeError } from '@/observability/error-detail';
import type { ServerLog } from '@/observability/server-log';
import type { ServerErrorContext } from '@/observability/server/report-server-error';
import { dbErrorLogFields } from './db-response';
import type { KitError } from './route-answers';

/** DbError codes a route's contract names, each as the code its client acts on. */
export type DbErrorMap<Code extends string> = Partial<Readonly<Record<DbErrorCode, Code>>>;

/** Sends an unexpected error to Sentry once SENTRY_DSN is set; does nothing before. */
export type ReportError = (error: unknown, context: ServerErrorContext) => Promise<void>;

export interface FailureContext {
  /** The route's name in log lines, such as `contacts.change`. */
  readonly route: string;
  /** The route file as Next.js names it, for error reports. */
  readonly routePath: string;
  readonly log: ServerLog;
  readonly report: ReportError;
}

/** What a thrown error comes to: a code the route's contract names, or one of the kit's. */
export type Failure<Code extends string> =
  | { readonly kind: 'route'; readonly error: Code }
  | { readonly kind: 'kit'; readonly error: KitError };

/**
 * Maps whatever a handler (or the user lookup before it) threw. A DbError
 * the route's contract names becomes that code (another device changed the
 * book: reload). Every other failure is logged by its fixed code or class
 * name, never its message, and answered with a fixed word: an outage is
 * `unavailable` (503, retry in 30 seconds), input the database refused is
 * `invalid_request`, and anything else is `internal_error` (500), reported
 * to Sentry as the bug it is.
 */
export async function failureOf<Code extends string>(
  error: unknown,
  dbErrors: DbErrorMap<Code>,
  context: FailureContext,
): Promise<Failure<Code>> {
  if (error instanceof DbError) {
    const named = dbErrors[error.code];
    if (named !== undefined) return { kind: 'route', error: named };
    context.log('api.db_failed', { route: context.route, ...dbErrorLogFields(error) });
    if (error.code === 'unavailable' || error.code === 'timeout') {
      return { kind: 'kit', error: 'unavailable' };
    }
    if (error.code === 'invalid_input') return { kind: 'kit', error: 'invalid_request' };
  } else {
    context.log('api.failed', { route: context.route, failure: describeError(error) });
  }
  await reportSafely(error, context);
  return { kind: 'kit', error: 'internal_error' };
}

/** A reporter that fails is logged; the route still answers. */
async function reportSafely(error: unknown, context: FailureContext): Promise<void> {
  try {
    await context.report(error, { routeType: 'route', routePath: context.routePath });
  } catch (reportError) {
    context.log('api.report_failed', {
      route: context.route,
      failure: describeError(reportError),
    });
  }
}
