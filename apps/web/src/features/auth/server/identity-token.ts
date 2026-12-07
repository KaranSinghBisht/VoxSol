import 'server-only';
import { errors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import { readPrivyPublicEnv, type EnvSource } from '../public-env';
import { guardKeySource, keySourceFailure, privyJwks } from './access-token';

/**
 * Privy identity tokens, verified without the app secret.
 *
 * Privy issues one per session once "Return user data in an identity
 * token" is on in its dashboard (User management, Authentication,
 * Advanced). It is a JWT signed ES256, `iss` privy.io, `aud` the app ID,
 * `sub` the user's DID, expiring about an hour after issue, with a
 * `linked_accounts` claim: a JSON array, as a string, of the user's linked
 * accounts (https://docs.privy.io/user-management/users/identity-tokens,
 * read 7 Dec 2026). Privy's own server SDK verifies it with the same helper,
 * options and app key set as an access token, and reads an embedded wallet
 * as `{ type: 'wallet', wallet_client_type: 'privy', chain_type, address }`
 * (@privy-io/node 0.43.0, lib/auth.js and lib/identity-token.js).
 */

export type IdentityResult =
  | {
      readonly ok: true;
      readonly userId: string;
      /** The user's embedded Solana wallets, as the token lists them. */
      readonly solanaWallets: readonly string[];
    }
  | { readonly ok: false; readonly reason: 'invalid' }
  | { readonly ok: false; readonly reason: 'unavailable'; readonly detail: string };

export type IdentityTokenVerifier = (token: string) => Promise<IdentityResult>;

const PRIVY_ISSUER = 'privy.io';
const PRIVY_DID_PREFIX = 'did:privy:';
const CLOCK_TOLERANCE_SECONDS = 5;
const MAX_TOKEN_LENGTH = 12_000;

const INVALID: IdentityResult = { ok: false, reason: 'invalid' };

/** One linked account, if it is an embedded Solana wallet: its address. */
function embeddedSolanaWallet(account: unknown): string | null {
  if (typeof account !== 'object' || account === null) return null;
  const entry = account as Record<string, unknown>;
  const embedded =
    entry.type === 'wallet' &&
    entry.wallet_client_type === 'privy' &&
    entry.chain_type === 'solana';
  return embedded && typeof entry.address === 'string' ? entry.address : null;
}

/** The embedded Solana wallets in a `linked_accounts` claim, or null if it isn't one. */
function solanaWalletsOf(claim: unknown): string[] | null {
  if (typeof claim !== 'string') return null;
  let accounts: unknown;
  try {
    accounts = JSON.parse(claim);
  } catch {
    // Not JSON: not a token Privy made.
    return null;
  }
  if (!Array.isArray(accounts)) return null;
  return accounts.map(embeddedSolanaWallet).filter((address) => address !== null);
}

function readIdentity(payload: JWTPayload): IdentityResult {
  const { sub } = payload;
  if (typeof sub !== 'string' || !sub.startsWith(PRIVY_DID_PREFIX)) return INVALID;
  if (sub.length === PRIVY_DID_PREFIX.length) return INVALID;
  const solanaWallets = solanaWalletsOf(payload.linked_accounts);
  return solanaWallets === null ? INVALID : { ok: true, userId: sub, solanaWallets };
}

/**
 * Checks identity tokens for one app: ES256 from one of the app's keys,
 * issuer privy.io, the app ID as audience, a live exp and nbf, a Privy DID
 * as subject, and a readable linked_accounts claim. A bad token is
 * `invalid`; keys that can't be fetched are `unavailable`; anything else
 * thrown is a bug and propagates.
 */
export function createIdentityTokenVerifier(options: {
  readonly appId: string;
  readonly jwks?: JWTVerifyGetKey;
}): IdentityTokenVerifier {
  const keys = guardKeySource(options.jwks ?? privyJwks(options.appId));
  return async (token) => {
    if (token.length === 0 || token.length > MAX_TOKEN_LENGTH) return INVALID;
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer: PRIVY_ISSUER,
        audience: options.appId,
        algorithms: ['ES256'],
        typ: 'JWT',
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        requiredClaims: ['exp', 'iat', 'sub', 'linked_accounts'],
      });
      return readIdentity(payload);
    } catch (error) {
      const detail = keySourceFailure(error);
      if (detail !== null) return { ok: false, reason: 'unavailable', detail };
      if (error instanceof errors.JOSEError) return INVALID;
      throw error;
    }
  };
}

/** Verifies with the app ID from the environment, read when called; unavailable without one. */
export function verifyPrivyIdentityToken(token: string, env: EnvSource): Promise<IdentityResult> {
  const privy = readPrivyPublicEnv(env);
  if (privy === null) {
    return Promise.resolve({ ok: false, reason: 'unavailable', detail: 'privy_env_invalid' });
  }
  return createIdentityTokenVerifier({ appId: privy.appId })(token);
}
