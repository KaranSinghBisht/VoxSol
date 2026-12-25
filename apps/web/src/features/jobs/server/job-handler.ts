import 'server-only';
import { DbError } from '@voxsol/db';
import type { EnvSource } from '@/features/auth/public-env';
import { reportConfigProblem } from '@/features/portfolio/server/config-report';
import { describeError } from '@/observability/error-detail';
import {
  logServerError,
  logServerInfo,
  logServerWarning,
  type LogValue,
  type ServerLog,
} from '@/observability/server-log';
import {
  reportServerError,
  type ServerErrorContext,
} from '@/observability/server/report-server-error';
import { notConfiguredResponse } from '@/server/db-response';
import { cronSecretState, isCronAuthorized } from './cron-auth';

export type JobName = 'sanctions_refresh' | 'token_facts' | 'housekeeping';

/** Counts, dates and fixed words: never an address, a name or text from upstream. */
export type JobFields = Readonly<Record<string, LogValue>>;

/**
 * - done: nothing for a person to do
 * - alert: a person must look (README.md says what each means); `reasons`
 *   are fixed words for the error report, `status` the route's answer
 * - not_configured: something the job needs isn't set up; `reason` says what
 */
export type JobOutcome =
  | { readonly kind: 'done'; readonly summary: JobFields; readonly log: JobFields }
  | {
      readonly kind: 'alert';
      readonly reasons: readonly string[];
      readonly status: 500 | 503;
      readonly summary: JobFields;
      readonly log: JobFields;
    }
  | { readonly kind: 'not_configured'; readonly reason: string };

export interface Job {
  readonly name: JobName;
  /** The route file as Next.js names it in error reports, never the URL asked for. */
  readonly routePath: string;
  readonly run: (env: EnvSource) => Promise<JobOutcome>;
}

/** An alert, as the error reporter receives it: the job and fixed reasons, nothing else. */
export class JobAlert extends Error {
  override readonly name = 'JobAlert';

  constructor(job: JobName, reasons: readonly string[]) {
    super(`${job}: ${reasons.join(' ')}`);
  }
}

export interface JobLoggers {
  readonly info: ServerLog;
  readonly warn: ServerLog;
  readonly error: ServerLog;
}

export interface JobRequestDeps {
  /** `process.env` in a route, a plain object in tests. */
  readonly env: EnvSource;
  readonly log?: JobLoggers;
  /** Sends an alert to Sentry once SENTRY_DSN is set; does nothing before. */
  readonly report?: (error: Error, context: ServerErrorContext) => Promise<void>;
}

const SERVER_LOGGERS: JobLoggers = {
  info: logServerInfo,
  warn: logServerWarning,
  error: logServerError,
};

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/**
 * Runs a scheduled job for an authorized request, and answers with a fixed
 * JSON summary: 200 when done, 500 or 503 for an alert (so the scheduler
 * shows the run as failed), 503 `not_configured`, or 401 for any request
 * without `Authorization: Bearer <CRON_SECRET>`, whether or not a secret is
 * set. Every answer is JSON and never cached.
 */
export async function handleJobRequest(
  request: Request,
  job: Job,
  deps: JobRequestDeps,
): Promise<Response> {
  const log = deps.log ?? SERVER_LOGGERS;
  const secret = cronSecretState(deps.env);
  // Once every 10 minutes per instance at most, so refused requests can't flood the log.
  if (secret !== 'ok')
    reportConfigProblem(log.error, 'jobs.cron_secret_unusable', { state: secret });
  if (!isCronAuthorized(request.headers, deps.env)) return unauthorized();
  const outcome = await runSafely(job, deps.env);
  return finish(job, outcome, log, deps.report ?? reportServerError);
}

async function runSafely(job: Job, env: EnvSource): Promise<JobOutcome> {
  try {
    return await job.run(env);
  } catch (error) {
    return failed(error);
  }
}

/** Why a step failed, in fixed words: a DbError's code, or an error's class and code. Never its message. */
export interface Failure {
  readonly failure: string;
  /** The database was unreachable or too slow: a 503, worth retrying. */
  readonly outage: boolean;
  readonly sqlState: string | null;
}

export function failureOf(error: unknown): Failure {
  if (!(error instanceof DbError)) {
    return { failure: describeError(error), outage: false, sqlState: null };
  }
  const outage = error.code === 'unavailable' || error.code === 'timeout';
  return { failure: `db_${error.code}`, outage, sqlState: error.sqlState ?? null };
}

/** A job that threw: an alert naming what failed. */
export function failed(error: unknown): JobOutcome {
  const { failure, outage, sqlState } = failureOf(error);
  return {
    kind: 'alert',
    reasons: ['failed', failure],
    status: outage ? 503 : 500,
    summary: { outcome: 'failed' },
    log: { outcome: 'failed', failure, sqlState },
  };
}

async function finish(
  job: Job,
  outcome: JobOutcome,
  log: JobLoggers,
  report: NonNullable<JobRequestDeps['report']>,
): Promise<Response> {
  if (outcome.kind === 'not_configured') {
    log.warn('jobs.not_configured', { job: job.name, reason: outcome.reason });
    return notConfiguredResponse();
  }
  const event = `jobs.${job.name}`;
  if (outcome.kind === 'done') {
    log.info(event, lineOf(false, outcome.log));
    return answer(200, { ...outcome.summary, job: job.name, alert: false });
  }
  log.error(event, lineOf(true, outcome.log));
  await raise(new JobAlert(job.name, outcome.reasons), job, log, report);
  return answer(outcome.status, {
    ...outcome.summary,
    error: 'job_alert',
    job: job.name,
    alert: true,
  });
}

/**
 * A run's log line. `alert` is first, so a line too long to keep whole still
 * says it, and is set again last: whether this run raised one is said here,
 * never by a job's own fields.
 */
function lineOf(alert: boolean, fields: JobFields): JobFields {
  return Object.assign({ alert }, fields, { alert });
}

/** Reports the alert; a reporter that fails is logged, and the route still answers. */
async function raise(
  alert: JobAlert,
  job: Job,
  log: JobLoggers,
  report: NonNullable<JobRequestDeps['report']>,
): Promise<void> {
  try {
    await report(alert, { routeType: 'route', routePath: job.routePath });
  } catch (error) {
    log.warn('jobs.alert_report_failed', { job: job.name, failure: describeError(error) });
  }
}

function answer(status: number, body: JobFields): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

/** The same answer whether the header is missing, wrong, or no secret is set. */
function unauthorized(): Response {
  return Response.json(
    { error: 'unauthorized' },
    { status: 401, headers: { ...NO_STORE, 'WWW-Authenticate': 'Bearer' } },
  );
}

/** Any method but GET (and HEAD, which Next.js answers with GET) on a job route. */
export function methodNotAllowed(): Response {
  return Response.json(
    { error: 'method_not_allowed' },
    { status: 405, headers: { ...NO_STORE, Allow: 'GET, HEAD' } },
  );
}
