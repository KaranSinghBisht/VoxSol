import 'server-only';
import { logServerError, type ServerLog } from '@/observability/server-log';
import type { EnvSource } from '../public-env';
import type { AccessTokenVerifier } from './access-token';
import { authenticateRequest, NO_STORE } from './request-auth';

export interface MeRequestDeps {
  /** `process.env` in the route, a plain object in tests. */
  readonly env: EnvSource;
  /** Builds the verifier for an app ID. Defaults to Privy's published keys. */
  readonly verifierFor?: (appId: string) => AccessTokenVerifier;
  readonly log?: ServerLog;
}

/**
 * GET /api/me: who is signed in, from the Privy access token in the
 * Authorization header. The next slice turns it into the profile load and the
 * users-table upsert. Responses never say why a token failed and are never
 * cached; server-side faults are logged, never returned.
 */
export async function handleMeRequest(request: Request, deps: MeRequestDeps): Promise<Response> {
  const auth = await authenticateRequest(request, { ...deps, log: deps.log ?? logServerError });
  if (!auth.ok) return auth.response;
  return Response.json({ userId: auth.userId }, { headers: NO_STORE });
}
