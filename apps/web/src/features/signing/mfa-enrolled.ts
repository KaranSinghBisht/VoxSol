import type { User } from '@privy-io/react-auth';

/**
 * Whether the session's user has an MFA method that counts for signing: a
 * passkey or an authenticator app. SMS doesn't count: a SIM swap would
 * pass it. Privy 3.52.1's promptMfa returns at once for a user with none,
 * so without one nothing is signed (sign-steps.ts, `mfa_not_enrolled`).
 * Read from the Privy session in this browser, as Privy reports it.
 */
export function mfaEnrolledOf(user: Pick<User, 'mfaMethods'> | null): boolean {
  if (user === null) return false;
  return user.mfaMethods.includes('passkey') || user.mfaMethods.includes('totp');
}
