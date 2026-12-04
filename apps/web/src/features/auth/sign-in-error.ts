import type { PrivyErrorCode } from '@privy-io/react-auth';

/**
 * PrivyErrorCode values. Privy declares that enum in its types but doesn't
 * export it at runtime, so these are strings, and `satisfies` breaks the
 * build if Privy drops one.
 *
 * USER_EXITED_AUTH_FLOW: the user closed the sign-in sheet.
 * ALLOWLIST_REJECTED: the account isn't on the beta's allowlist. In Privy
 * 3.52.1 the Google, email-code and passkey sign-ins report it to `onError`
 * as they open Privy's "You don't have access" screen; closing that screen
 * then reports USER_EXITED_AUTH_FLOW.
 */
const USER_CLOSED_SHEET = 'exited_auth_flow' satisfies `${PrivyErrorCode}`;
const NOT_ON_ALLOWLIST = 'allowlist_rejected' satisfies `${PrivyErrorCode}`;

/** What the signed-out view says under "Sign in" after Privy's login reports an error. */
export type SignInProblem = 'none' | 'failed' | 'not-invited';

/** A tap on "Sign in", or an error code from Privy's login. */
export type SignInEvent =
  { readonly kind: 'tap' } | { readonly kind: 'error'; readonly code: string };

/**
 * The problem to show after `event`. A tap starts a new attempt with none.
 * Closing the sheet keeps what is there: Privy reports a failure while its
 * own error screen is open, over our page, so the message can only be read
 * once the visitor closes that screen.
 */
export function signInProblemAfter(current: SignInProblem, event: SignInEvent): SignInProblem {
  if (event.kind === 'tap') return 'none';
  if (event.code === NOT_ON_ALLOWLIST) return 'not-invited';
  if (event.code === USER_CLOSED_SHEET) return current;
  return 'failed';
}
