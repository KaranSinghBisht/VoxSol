import 'server-only';
import { DbError, upsertUser } from '@voxsol/db';
import { onboardingStateOf } from '@/features/onboarding/server/onboarding-state';
import { describeError } from '@/observability/error-detail';
import { reportServerError } from '@/observability/server/report-server-error';
import { logServerError, type ServerLog } from '@/observability/server-log';
import { getDb, type DbAccess } from '@/server/db';
import { dbErrorLogFields } from '@/server/db-response';
import { rateLimitedResponse } from '@/server/route-answers';
import type { ReportError } from '@/server/route-failure';
import { INSTANCE_BUDGETS } from '@/server/route-budget';
import type { RequestBudget } from '@/security/request-budget';
import type { EnvSource } from '../public-env';
import type { AccessTokenVerifier } from './access-token';
import { authenticateRequest, NO_STORE } from './request-auth';

export interface MeRequestDeps {
  /** `process.env` in the route, a plain object in tests. */
  readonly env: EnvSource;
  /** Builds the verifier for an app ID. Defaults to Privy's published keys. */
  readonly verifierFor?: (appId: string) => AccessTokenVerifier;
  readonly log?: ServerLog;
  /** Defaults to getDb (server/db.ts). */
  readonly database?: (env: EnvSource) => DbAccess;
  /** Defaults to the user routes' read budget (server/route-budget.ts). */
  readonly budget?: RequestBudget;
  /** Sends a bug to Sentry once SENTRY_DSN is set. */
  readonly report?: ReportError;
}

/**
 * GET /api/me: who is signed in, from the Privy access token in the
 * Authorization header, and whether first use is `required` or `done`
 * (features/onboarding/contract.ts). Responses never say why a token failed
 * and are never cached; server-side faults are logged, never returned.
 *
 * Without a database the answer is exactly what it was before first use
 * existed, `{ userId }` with no request budget, so the live site keeps
 * working until one is set up. With one, the request spends the read budget
 * and creates or touches the user's row. Should that fail (the database, or
 * a bug), the answer is `{ userId }` again: the session check still passes,
 * the first-use screen stays away, and every route that needs first use
 * still refuses on its own.
 */
export async function handleMeRequest(request: Request, deps: MeRequestDeps): Promise<Response> {
  const log = deps.log ?? logServerError;
  const auth = await authenticateRequest(request, { ...deps, log });
  if (!auth.ok) return auth.response;
  const signedIn = { userId: auth.userId };
  const access = (deps.database ?? getDb)(deps.env);
  if (!access.ok) return Response.json(signedIn, { headers: NO_STORE });

  const budget = await (deps.budget ?? INSTANCE_BUDGETS.read)(auth.userId);
  if (!budget.ok) return rateLimitedResponse(budget.retryAfterSeconds);
  try {
    const user = await upsertUser(access.db, auth.userId);
    const onboarding = onboardingStateOf(user);
    return Response.json({ ...signedIn, onboarding }, { headers: NO_STORE });
  } catch (error) {
    await recordFailure(error, deps, log);
    return Response.json(signedIn, { headers: NO_STORE });
  }
}

/**
 * A database error is logged by its code; anything else is a bug, logged by
 * its class name and reported. Either way the answer stays the session
 * check it was before first use existed, never the framework's own 500.
 */
async function recordFailure(error: unknown, deps: MeRequestDeps, log: ServerLog): Promise<void> {
  if (error instanceof DbError) {
    log('me.db_failed', dbErrorLogFields(error));
    return;
  }
  log('me.failed', { failure: describeError(error) });
  try {
    await (deps.report ?? reportServerError)(error, {
      routeType: 'route',
      routePath: '/api/me/route',
    });
  } catch (reportError) {
    log('me.report_failed', { failure: describeError(reportError) });
  }
}
