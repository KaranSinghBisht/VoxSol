import 'server-only';
import { logServerError } from '../server-log';
import { readSentryConfig, securityEndpoint } from '../sentry-config';
import { LEGACY_TYPE, readViolations, REPORTING_TYPE } from './csp-violation';
import { answer, forwardToSentry, readBody, type MonitoringDeps } from './forward';
import { reportBudget } from './report-budget';

/** A violation report is under a kilobyte; a Reporting API batch holds a few. */
const MAX_REPORT_BYTES = 64_000;
/** Violations passed on from one request; a batch rarely holds more. */
const MAX_FORWARDED = 3;

function parseJson(body: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    // Not JSON: readViolations refuses undefined.
    return undefined;
  }
}

/**
 * POST /api/monitoring/csp: Content-Security-Policy violation reports, which
 * the policy names only once a DSN is set (security/csp.ts). Both formats
 * come in: report-uri's single report, and the Reporting API's batch, which
 * Chrome sends alone when report-to is present. Each violation goes to
 * Sentry's security endpoint as a legacy report (the format its docs
 * describe), cleaned by csp-violation.ts, so a source the policy is
 * missing, such as a new one after a Privy upgrade, shows up as an alert.
 * The budget (report-budget.ts) is checked before the body is read.
 *
 * Without a DSN this answers 404, like any unknown /api path.
 */
export async function handleCspReport(request: Request, deps: MonitoringDeps): Promise<Response> {
  const config = readSentryConfig(deps.env);
  if (config === null) return answer(404, 'not_found');
  const contentType = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (contentType !== LEGACY_TYPE && contentType !== REPORTING_TYPE) {
    return answer(415, 'unsupported_type');
  }
  const budget = (deps.budget ?? reportBudget())(request);
  if (!budget.ok) {
    return answer(429, 'too_many_requests', [['retry-after', String(budget.retryAfterSeconds)]]);
  }
  const body = await readBody(request, MAX_REPORT_BYTES);
  if (body === null) return answer(413, 'too_large');
  const violations = readViolations(contentType, parseJson(body));
  if (violations === null) return answer(400, 'bad_request');
  const forwardDeps = { fetch: deps.fetch ?? fetch, log: deps.log ?? logServerError };
  const answers = await Promise.all(
    violations
      .slice(0, MAX_FORWARDED)
      .map((report) =>
        forwardToSentry(
          securityEndpoint(config),
          LEGACY_TYPE,
          JSON.stringify(report),
          forwardDeps,
          'observability.sentry_unavailable',
        ),
      ),
  );
  return answers.find((response) => response.status !== 200) ?? answer(200);
}
