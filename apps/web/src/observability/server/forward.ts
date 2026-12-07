import 'server-only';
import type { EnvSource } from '@/features/auth/public-env';
import { describeError } from '../error-detail';
import { readSentryConfig } from '../sentry-config';
import type { ServerLog } from '../server-log';
import type { ReportBudget } from './report-budget';

/** What the two monitoring routes take: `process.env` in the route, stand-ins in tests. */
export interface MonitoringDeps {
  readonly env: EnvSource;
  readonly fetch?: typeof fetch;
  readonly log?: ServerLog;
  /** Per client and per instance; defaults to this instance's shared one. */
  readonly budget?: ReportBudget;
  /** When reading the body gives up; defaults to 10 seconds from the call (read-body.ts). */
  readonly deadline?: () => AbortSignal;
}

/** Sentry answers in well under a second; a function shouldn't wait on it for long. */
const FORWARD_TIMEOUT_MS = 5_000;

/** A JSON answer that is never cached, like every other /api answer. */
export function answer(status: number, error?: string, headers?: [string, string][]): Response {
  const merged = new Headers(headers);
  merged.set('Cache-Control', 'no-store');
  return Response.json(error === undefined ? {} : { error }, { status, headers: merged });
}

/**
 * Any method but POST on a monitoring route: without a DSN the route doesn't
 * exist (404, like any unknown /api path); with one, 405.
 */
export function otherMethod(env: EnvSource): Response {
  if (readSentryConfig(env) === null) return answer(404, 'not_found');
  return answer(405, 'method_not_allowed', [['allow', 'POST']]);
}

/** A budget's refusal, with how long to wait. */
export function tooMany(retryAfterSeconds: number): Response {
  return answer(429, 'too_many_requests', [['retry-after', String(retryAfterSeconds)]]);
}

/** Sentry's rate-limit headers, passed back so the browser SDK backs off. */
const PASSED_BACK = ['retry-after', 'x-sentry-rate-limits'];

/** Sentry's status as ours: any success is 200, its own fault is our 502, a refusal (429 included) passes. */
function statusFrom(upstream: number): number {
  if (upstream >= 500) return 502;
  return upstream >= 200 && upstream < 300 ? 200 : upstream;
}

/**
 * POSTs `body` to Sentry with only a content type: no cookie, header or
 * address of the visitor goes with it, and a redirect is refused rather than
 * followed. Answers with Sentry's status and rate-limit headers, or 502 when
 * Sentry fails, which is logged as `event` with a status or a class name only.
 */
export async function forwardToSentry(
  url: string,
  contentType: string,
  body: string,
  deps: Required<Pick<MonitoringDeps, 'fetch' | 'log'>>,
  event: string,
): Promise<Response> {
  try {
    const response = await deps.fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
    });
    await response.body?.cancel();
    if (response.status >= 500) deps.log(event, { status: response.status });
    const headers = PASSED_BACK.flatMap((name): [string, string][] => {
      const value = response.headers.get(name);
      return value === null ? [] : [[name, value]];
    });
    return answer(statusFrom(response.status), undefined, headers);
  } catch (error) {
    deps.log(event, { error: describeError(error) });
    return answer(502, 'unavailable');
  }
}
