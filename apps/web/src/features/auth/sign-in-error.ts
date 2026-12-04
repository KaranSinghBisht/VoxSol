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

/**
 * The problem to show after Privy's login reports `code`. Closing the sheet
 * is no failure, and it clears an earlier one, but it keeps a refusal: most
 * visitors leave Privy's "no access" screen by closing it, and the reason
 * must still be on the page after they do. A new tap on "Sign in" starts
 * again from 'none'.
 */
export function signInProblemAfter(current: SignInProblem, code: string): SignInProblem {
  if (code === NOT_ON_ALLOWLIST) return 'not-invited';
  if (code === USER_CLOSED_SHEET) return current === 'not-invited' ? current : 'none';
  return 'failed';
}
