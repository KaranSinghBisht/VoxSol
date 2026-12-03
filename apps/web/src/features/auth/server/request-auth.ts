import 'server-only';
import type { ServerLog } from '@/observability/server-log';
import { readPrivyPublicEnv, type EnvSource } from '../public-env';
import {
  createAccessTokenVerifier,
  readBearerToken,
  type AccessTokenVerifier,
} from './access-token';

export const NO_STORE = { 'Cache-Control': 'no-store' } as const;
/** How long a client should wait before retrying after a fault on our side or upstream. */
export const RETRY_AFTER_SECONDS = 30;

export interface RequestAuthDeps {
  /** `process.env` in a route, a plain object in tests. */
  readonly env: EnvSource;
  /** Builds the verifier for an app ID. Defaults to Privy's published keys. */
  readonly verifierFor?: (appId: string) => AccessTokenVerifier;
  readonly log: ServerLog;
}

/** The signed-in user, or the response to send instead. */
export type RequestAuth =
  | { readonly ok: true; readonly userId: string }
  | { readonly ok: false; readonly response: Response };

/**
 * Checks the Privy access token in a request's Authorization header, for
 * every API route that needs a signed-in user. Refusals never say why a token
 * failed; server-side faults are logged and answered with a 503.
 */
export async function authenticateRequest(
  request: Request,
  deps: RequestAuthDeps,
): Promise<RequestAuth> {
  const bearer = readBearerToken(request.headers);
  if (!bearer.ok) return refuse(unauthorized(bearer.reason));

  const privy = readPrivyPublicEnv(deps.env);
  if (!privy) {
    deps.log('auth.privy_env_invalid');
    return refuse(unavailable());
  }

  const verify = (deps.verifierFor ?? defaultVerifierFor)(privy.appId);
  const result = await verify(bearer.token);
  if (result.ok) return { ok: true, userId: result.userId };
  if (result.reason === 'unavailable') {
    deps.log('auth.privy_keys_unavailable', { detail: result.detail });
    return refuse(unavailable());
  }
  return refuse(unauthorized(result.reason === 'missing' ? 'missing' : 'invalid'));
}

function defaultVerifierFor(appId: string): AccessTokenVerifier {
  return createAccessTokenVerifier({ appId });
}

function refuse(response: Response): RequestAuth {
  return { ok: false, response };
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

/** A 503 for a fault on our side, such as missing configuration or unreachable keys. */
export function unavailable(): Response {
  return Response.json(
    { error: 'unavailable' },
    { status: 503, headers: { ...NO_STORE, 'Retry-After': String(RETRY_AFTER_SECONDS) } },
  );
}
