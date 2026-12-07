import 'server-only';
import { DbError, upsertUser } from '@voxsol/db';
import { onboardingStateOf } from '@/features/onboarding/server/onboarding-state';
import { logServerError, type ServerLog } from '@/observability/server-log';
import { getDb, type DbAccess } from '@/server/db';
import { dbErrorLogFields } from '@/server/db-response';
import { rateLimitedResponse } from '@/server/route-answers';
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
 * and creates or touches the user's row. Should the database fail, the
 * answer is `{ userId }` again: the session check still passes, the
 * first-use screen stays away, and every route that needs first use still
 * refuses on its own.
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
    if (!(error instanceof DbError)) throw error;
    log('me.db_failed', dbErrorLogFields(error));
    return Response.json(signedIn, { headers: NO_STORE });
  }
}
