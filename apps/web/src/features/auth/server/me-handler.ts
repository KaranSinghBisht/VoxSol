import 'server-only';
import { logServerError, type ServerLog } from '@/observability/server-log';
import { readPrivyPublicEnv, type EnvSource } from '../public-env';
import {
  createAccessTokenVerifier,
  readBearerToken,
  type AccessTokenVerifier,
} from './access-token';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;
/** How long a client should wait before retrying while Privy's keys are unreachable. */
const RETRY_AFTER_SECONDS = 30;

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
  const log = deps.log ?? logServerError;
  const bearer = readBearerToken(request.headers);
  if (!bearer.ok) return unauthorized(bearer.reason);

  const privy = readPrivyPublicEnv(deps.env);
  if (!privy) {
    log('auth.privy_env_invalid');
    return unavailable();
  }

  const verify = (deps.verifierFor ?? defaultVerifierFor)(privy.appId);
  const result = await verify(bearer.token);
  if (result.ok) return Response.json({ userId: result.userId }, { headers: NO_STORE });
  if (result.reason === 'unavailable') {
    log('auth.privy_keys_unavailable', { detail: result.detail });
    return unavailable();
  }
  return unauthorized(result.reason === 'missing' ? 'missing' : 'invalid');
}

function defaultVerifierFor(appId: string): AccessTokenVerifier {
  return createAccessTokenVerifier({ appId });
}

/**
 * RFC 6750 section 3: a bare challenge when the request carried no token, and
 * error="invalid_token" when it carried one that failed, so the client knows
 * to refresh it or sign in again.
 */
function unauthorized(kind: 'missing' | 'invalid'): Response {
  const challenge = kind === 'missing' ? 'Bearer' : 'Bearer error="invalid_token"';
  return Response.json(
    { error: 'unauthorized' },
    { status: 401, headers: { ...NO_STORE, 'WWW-Authenticate': challenge } },
  );
}

function unavailable(): Response {
  return Response.json(
    { error: 'unavailable' },
    { status: 503, headers: { ...NO_STORE, 'Retry-After': String(RETRY_AFTER_SECONDS) } },
  );
}
