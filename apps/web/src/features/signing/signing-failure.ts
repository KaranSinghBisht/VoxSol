/**
 * Why a signature didn't come back. A fixed list, so the UI can translate
 * each and a log can carry it as a code; Privy's own messages never reach
 * the screen.
 * - cancelled: the user closed the passkey or MFA prompt;
 * - mfa_not_enrolled: no passkey or authenticator app is enrolled, so
 *   Privy would sign without asking for one; nothing is asked of the wallet;
 * - mfa_failed: the passkey or code was wrong, too many tries, or Privy's
 *   own MFA timeout;
 * - timed_out: the MFA prompt or the signature didn't settle in time;
 * - wallet_unavailable: no embedded wallet to sign with, or Privy failed;
 * - not_supported: this browser can't verify signatures (no Ed25519 in
 *   WebCrypto), so nothing is signed that couldn't be checked;
 * - changed_after_signing: what came back is not a valid signature of
 *   exactly what was asked, by this wallet;
 * - not_checked: a transaction that checkTransaction did not pass, or that
 *   isn't the session wallet's, which is never sent to the wallet at all;
 * - withheld: after the passkey, the fresh copy to sign was not what the
 *   user had approved, or there was none. The screen that asked for the
 *   signature has already said so.
 */
export const SIGNING_FAILURES = [
  'cancelled',
  'mfa_not_enrolled',
  'mfa_failed',
  'timed_out',
  'wallet_unavailable',
  'not_supported',
  'changed_after_signing',
  'not_checked',
  'withheld',
] as const;

export type SigningFailure = (typeof SIGNING_FAILURES)[number];

/**
 * Privy's error types for a failed MFA check, read from Privy 3.52.1's
 * source (dist/esm/index-*.mjs: the list its errorIndicatesMfa* helpers
 * test). Re-check on every Privy upgrade.
 */
const MFA_FAILED_TYPES = new Set([
  'missing_or_invalid_mfa',
  'mfa_verification_max_attempts_reached',
  'mfa_timeout',
]);

/** Privy 3.52.1 rejects a closed MFA prompt with a client error whose message is exactly this. */
const MFA_CANCELLED_MESSAGE = 'MFA canceled';

function field(error: unknown, name: string): unknown {
  if (typeof error !== 'object' || error === null || !(name in error)) return undefined;
  return (error as Record<string, unknown>)[name];
}

/**
 * What a rejection from Privy's MFA prompt or signing call means, as one of
 * the fixed failures. Only the error's type, name and that one fixed
 * message are read; anything unknown is wallet_unavailable.
 */
export function signingFailureOf(error: unknown): SigningFailure {
  const type = field(error, 'type');
  if (typeof type === 'string' && MFA_FAILED_TYPES.has(type)) return 'mfa_failed';
  if (type === 'client_error' && field(error, 'message') === MFA_CANCELLED_MESSAGE) {
    return 'cancelled';
  }
  // A passkey prompt the user dismissed, should one ever reach this far.
  if (field(error, 'name') === 'NotAllowedError') return 'cancelled';
  return 'wallet_unavailable';
}
