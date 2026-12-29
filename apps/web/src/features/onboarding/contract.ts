import type { FirstUseStatement } from '@voxsol/solana/message';
import * as z from 'zod';
import { KIT_ERRORS } from '@/features/auth/api-errors';
import {
  Base58Address,
  Base58Signature,
  DocumentVersion,
  IsoTime,
  PrivyUserId,
} from '@/features/signing/wire-fields';

/**
 * The API contract for first use, shared by the browser and the server
 * routes. Every body is JSON; every error is `{ "error": <code> }` with one
 * of the fixed codes below and its status; nothing is cached.
 */

/**
 * The versions a user accepts today: the "Last updated" day of each document
 * in content/legal. A new version asks everyone to confirm again.
 */
export const CURRENT_TERMS_VERSION = '2026-12-24';
export const CURRENT_PRIVACY_VERSION = '2026-12-24';

/**
 * Whether the user still has to confirm first use. The server sends
 * `required` until it has stored a valid first-use statement for the
 * current versions, then `done`. A server that doesn't support it yet
 * leaves the field out, and the app behaves as before.
 *
 * The first-use screen in the browser is a courtesy only: it can be
 * skipped by anyone who calls the API directly. Every server route that
 * needs first use, sends and swaps included, must check for a stored
 * statement itself and refuse with `onboarding_required` (403) without one.
 */
export const ONBOARDING_STATES = ['required', 'done'] as const;
export type OnboardingState = (typeof ONBOARDING_STATES)[number];

/** GET /api/me, 200. Other fields may follow; they are ignored. 401 `unauthorized` as before. */
export const MeResponse = z.object({
  userId: PrivyUserId,
  onboarding: z.enum(ONBOARDING_STATES).optional(),
});
export type MeResponse = z.infer<typeof MeResponse>;

/**
 * A Privy identity token: a compact JWT (three base64url parts). Privy
 * keeps it small, but it lists every linked account, so the cap is roomy.
 */
export const IdentityToken = z
  .string()
  .max(12_000)
  .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);

/**
 * POST /api/onboarding: the first-use statement's fields, the wallet's
 * signature, and the session's Privy identity token (getIdentityToken from
 * @privy-io/react-auth). The server verifies the identity token against
 * Privy's published keys and requires its subject to be the session's user
 * and `wallet` to be that user's embedded Solana wallet among its linked
 * accounts. It then rebuilds the exact bytes with
 * `buildSignedMessage(firstUseStatementOf(body))` from @voxsol/solana/message
 * and verifies them with `verifySignedMessage(bytes, signature, { kind:
 * 'first_use', wallet })`, after checking that `userId` is the session's
 * user, both versions are the current ones, and `signedAt` is recent.
 * The identity token isn't part of what the user signs.
 */
export const OnboardingRequest = z.strictObject({
  wallet: Base58Address,
  userId: PrivyUserId,
  termsVersion: DocumentVersion,
  privacyVersion: DocumentVersion,
  signedAt: IsoTime,
  signature: Base58Signature,
  identityToken: IdentityToken,
});
export type OnboardingRequest = z.infer<typeof OnboardingRequest>;

/** POST /api/onboarding, 200: the statement is stored and first use is done. */
export const OnboardingResponse = z.object({ onboarding: z.literal('done') });

/**
 * Every error POST /api/onboarding may answer with, and its status: the
 * route kit's own (KIT_ERRORS: invalid_request, unauthorized,
 * forbidden_origin, onboarding_required, method_not_allowed,
 * idempotency_key_reused, rate_limited, internal_error, unavailable,
 * not_configured) and this route's.
 */
export const ONBOARDING_ERRORS = {
  ...KIT_ERRORS,
  /** `userId` is not the session's user. */
  wrong_user: 403,
  /** `wallet` is not the wallet already bound to this user. */
  wrong_wallet: 403,
  /**
   * The identity token is missing, invalid, expired, for another user, or
   * doesn't list `wallet` as the user's embedded Solana wallet.
   */
  identity_unverified: 403,
  /** A version is not the current one: the page is older than the documents. */
  outdated_version: 409,
  /** VoxSol can't serve this wallet (sanctions screening listed it). Final. */
  address_blocked: 422,
  /** `signedAt` is too far in the past or the future. */
  stale_signature: 422,
  /** The signature doesn't verify over the rebuilt bytes. */
  signature_invalid: 422,
  /** Cuba, Iran, North Korea, Syria, or Crimea, Donetsk or Luhansk. */
  region_not_served: 403,
} as const;
export type OnboardingError = keyof typeof ONBOARDING_ERRORS;

export const OnboardingErrorBody = z.object({
  error: z.enum(Object.keys(ONBOARDING_ERRORS) as [OnboardingError, ...OnboardingError[]]),
});

/** The statement a request stands for, ready for buildSignedMessage. */
export function firstUseStatementOf(request: OnboardingRequest): FirstUseStatement {
  return {
    kind: 'first_use',
    wallet: request.wallet,
    userId: request.userId,
    termsVersion: request.termsVersion,
    privacyVersion: request.privacyVersion,
    signedAt: request.signedAt,
  };
}
