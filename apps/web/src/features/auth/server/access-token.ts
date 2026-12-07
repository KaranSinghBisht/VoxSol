import 'server-only';
import { createRemoteJWKSet, errors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import { describeError } from '@/observability/error-detail';

/** Privy access tokens are well under 1 KB. Anything over this is refused before parsing. */
export const MAX_TOKEN_LENGTH = 4096;

const PRIVY_ISSUER = 'privy.io';
const PRIVY_DID_PREFIX = 'did:privy:';
/** Seconds of clock skew allowed when checking exp and nbf. */
const CLOCK_TOLERANCE_SECONDS = 5;
/** RFC 6750: "Bearer" in any case, one or more spaces, then exactly one b64token. */
const BEARER_HEADER = /^Bearer +([A-Za-z0-9\-._~+/]+=*)$/i;
/**
 * Privy's own server SDK caches the key set for 60 minutes and refetches for
 * an unknown kid at most every 10 minutes (@privy-io/node 0.42.0,
 * lib/auth.js). The trade-off: right after a key rotation, a token naming the
 * new kid reads as invalid until the next refetch is allowed.
 */
const JWKS_CACHE_MAX_AGE_MS = 60 * 60 * 1000;
const JWKS_COOLDOWN_MS = 10 * 60 * 1000;

/** Why a token was refused. 'unavailable' means the keys couldn't be fetched, so nobody can be checked. */
export type AccessTokenResult =
  | { readonly ok: true; readonly userId: string; readonly sessionId: string }
  | { readonly ok: false; readonly reason: 'missing' | 'invalid' | 'expired' }
  | { readonly ok: false; readonly reason: 'unavailable'; readonly detail: string };

export type BearerTokenResult =
  | { readonly ok: true; readonly token: string }
  | { readonly ok: false; readonly reason: 'missing' | 'invalid' };

export type AccessTokenVerifier = (token: string) => Promise<AccessTokenResult>;

export interface AccessTokenVerifierOptions {
  /** The Privy app ID: the audience every token must name. */
  readonly appId: string;
  /** Where the verification keys come from. Defaults to Privy's published JWKS for the app. */
  readonly jwks?: JWTVerifyGetKey;
}

/** The token from an `Authorization: Bearer <token>` header, or why there is none. */
export function readBearerToken(headers: Headers): BearerTokenResult {
  const value = headers.get('authorization');
  if (!value) return { ok: false, reason: 'missing' };

  const token = BEARER_HEADER.exec(value)?.[1];
  if (token === undefined || token.length > MAX_TOKEN_LENGTH) {
    return { ok: false, reason: 'invalid' };
  }
  return { ok: true, token };
}

/**
 * Checks Privy access tokens: an ES256 signature from one of the app's keys,
 * issuer privy.io, the app ID as audience, a live exp and nbf, a Privy DID as
 * subject and a session ID. Bad tokens and unreachable keys come back as
 * results. Any other error is a bug, not a bad token, so it propagates.
 */
export function createAccessTokenVerifier({
  appId,
  jwks,
}: AccessTokenVerifierOptions): AccessTokenVerifier {
  const keys = guardKeySource(jwks ?? privyJwks(appId));

  return async (token) => {
    if (token.length === 0) return failure('missing');
    if (token.length > MAX_TOKEN_LENGTH) return failure('invalid');
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer: PRIVY_ISSUER,
        audience: appId,
        algorithms: ['ES256'],
        // Privy's own server SDK checks typ too.
        typ: 'JWT',
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        requiredClaims: ['exp', 'iat', 'sub', 'sid'],
      });
      return readSession(payload);
    } catch (error) {
      return classify(error);
    }
  };
}

function readSession(payload: JWTPayload): AccessTokenResult {
  const { sub, sid } = payload;
  if (typeof sub !== 'string' || !sub.startsWith(PRIVY_DID_PREFIX)) return failure('invalid');
  if (sub.length === PRIVY_DID_PREFIX.length) return failure('invalid');
  if (typeof sid !== 'string' || sid.length === 0) return failure('invalid');
  return { ok: true, userId: sub, sessionId: sid };
}

/** The cause, by fixed words, when `error` says the key source failed; null otherwise. */
export function keySourceFailure(error: unknown): string | null {
  return error instanceof KeySourceUnavailable ? error.detail : null;
}

function classify(error: unknown): AccessTokenResult {
  if (error instanceof KeySourceUnavailable) {
    return { ok: false, reason: 'unavailable', detail: error.detail };
  }
  if (error instanceof errors.JWTExpired) return failure('expired');
  if (error instanceof errors.JOSEError) return failure('invalid');
  throw error;
}

function failure(reason: 'missing' | 'invalid' | 'expired'): AccessTokenResult {
  return { ok: false, reason };
}

/**
 * The keys could not be fetched, so a good token can't be told from a bad one.
 * `detail` names the cause for the logs by its class name and fixed codes
 * alone, such as "JWKSTimeout (ERR_JWKS_TIMEOUT)" or "TypeError
 * (ECONNRESET)" (see describeError). Never its message, which could quote
 * the token or text Privy's server sent back.
 */
class KeySourceUnavailable extends Error {
  readonly detail: string;

  constructor(cause: unknown) {
    super('Privy verification keys are unavailable', { cause });
    this.detail = describeError(cause);
  }
}

/**
 * Passes on the key source's verdicts about the token (no key, or more than
 * one, for its kid) and marks every other failure as the key source being
 * unavailable: a network error, a timeout, a non-200 response or a malformed
 * key set.
 */
export function guardKeySource(getKey: JWTVerifyGetKey): JWTVerifyGetKey {
  return async (header, token) => {
    try {
      return await getKey(header, token);
    } catch (error) {
      if (error instanceof errors.JWKSNoMatchingKey) throw error;
      if (error instanceof errors.JWKSMultipleMatchingKeys) throw error;
      throw new KeySourceUnavailable(error);
    }
  };
}

const privyKeySets = new Map<string, JWTVerifyGetKey>();

/**
 * Privy's published keys for one app. jose fetches them on first use, caches
 * them, and refetches when a token names a kid it hasn't seen, so a key
 * rotation needs no deploy. The URL is the one Privy's own server SDK uses
 * (@privy-io/node 0.42.0, lib/auth.js); auth.privy.io serves the same keys.
 */
export function privyJwks(appId: string): JWTVerifyGetKey {
  const cached = privyKeySets.get(appId);
  if (cached) return cached;

  const url = new URL(`https://api.privy.io/v1/apps/${encodeURIComponent(appId)}/jwks.json`);
  const keySet = createRemoteJWKSet(url, {
    cacheMaxAge: JWKS_CACHE_MAX_AGE_MS,
    cooldownDuration: JWKS_COOLDOWN_MS,
  });
  privyKeySets.set(appId, keySet);
  return keySet;
}
