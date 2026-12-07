import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Every secret the authorization server hands out is 32 random bytes in
 * base64url behind a fixed prefix that says what it is (so a leaked one is
 * easy to recognise in a log or a repository), and only its SHA-256 is
 * stored. With 256 bits of randomness the hash can't be searched back, so a
 * copy of the database gives no usable token, and no server key is needed:
 * there is nothing to sign, and nothing whose theft would mint tokens.
 */
export const SECRET_KINDS = {
  /** A pending authorization request: the consent page's handle on it. */
  request: 'vxs_rq_',
  code: 'vxs_ac_',
  access: 'vxs_at_',
  refresh: 'vxs_rt_',
} as const;
export type SecretKind = keyof typeof SECRET_KINDS;

const SECRET_BYTES = 32;
/** A prefix and 43 base64url characters. */
const SECRET_SHAPE = /^vxs_(?:rq|ac|at|rt)_[A-Za-z0-9_-]{43}$/;

export function newSecret(kind: SecretKind): string {
  return SECRET_KINDS[kind] + randomBytes(SECRET_BYTES).toString('base64url');
}

/** Whether a presented value could be a secret of this kind; anything else is refused unhashed. */
export function hasSecretShape(value: string, kind: SecretKind): boolean {
  return SECRET_SHAPE.test(value) && value.startsWith(SECRET_KINDS[kind]);
}

/** What the store keeps and looks up by: SHA-256, hex. */
export function secretHash(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** RFC 7636 section 4.1: 43 to 128 unreserved characters. */
const VERIFIER_SHAPE = /^[A-Za-z0-9._~-]{43,128}$/;
/** An S256 challenge: base64url of a SHA-256, 43 characters. */
export const CHALLENGE_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/**
 * Whether a code verifier matches the S256 challenge the authorization
 * request carried (RFC 7636 section 4.6), compared in constant time.
 */
export function verifierMatches(verifier: string, challenge: string): boolean {
  if (!VERIFIER_SHAPE.test(verifier) || !CHALLENGE_SHAPE.test(challenge)) return false;
  const computed = Buffer.from(createHash('sha256').update(verifier, 'ascii').digest('base64url'));
  const expected = Buffer.from(challenge);
  return computed.length === expected.length && timingSafeEqual(computed, expected);
}
