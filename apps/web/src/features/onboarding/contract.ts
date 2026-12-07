import type { FirstUseStatement } from '@voxsol/solana/message';
import { z } from 'zod';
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

/** The versions a user accepts today: the beta drafts of 2 December 2026 (content/legal). */
export const CURRENT_TERMS_VERSION = '2026-12-02';
export const CURRENT_PRIVACY_VERSION = '2026-12-02';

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
 * POST /api/onboarding: the first-use statement's fields and the wallet's
 * signature. The server rebuilds the exact bytes with
 * `buildSignedMessage(firstUseStatementOf(body))` from @voxsol/solana/message
 * and verifies them with `verifySignedMessage(bytes, signature, { kind:
 * 'first_use', wallet })`, after checking that `userId` is the session's
 * user, `wallet` is that user's embedded wallet, both versions are the
 * current ones, and `signedAt` is recent.
 */
export const OnboardingRequest = z.strictObject({
  wallet: Base58Address,
  userId: PrivyUserId,
  termsVersion: DocumentVersion,
  privacyVersion: DocumentVersion,
  signedAt: IsoTime,
  signature: Base58Signature,
});
export type OnboardingRequest = z.infer<typeof OnboardingRequest>;

/** POST /api/onboarding, 200: the statement is stored and first use is done. */
export const OnboardingResponse = z.object({ onboarding: z.literal('done') });

/** Every error POST /api/onboarding may answer with, and its status. */
export const ONBOARDING_ERRORS = {
  /** The body isn't JSON, or doesn't match OnboardingRequest. */
  invalid_request: 400,
  /** No valid access token. */
  unauthorized: 401,
  /** `userId` is not the session's user. */
  wrong_user: 403,
  /** `wallet` is not the session user's embedded wallet. */
  wrong_wallet: 403,
  /** A version is not the current one: the page is older than the documents. */
  outdated_version: 409,
  /** `signedAt` is too far in the past or the future. */
  stale_signature: 422,
  /** The signature doesn't verify over the rebuilt bytes. */
  signature_invalid: 422,
  /** Too many requests; Retry-After says when to come back. */
  rate_limited: 429,
  /** The server can't store it now, such as with no database yet. */
  unavailable: 503,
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
