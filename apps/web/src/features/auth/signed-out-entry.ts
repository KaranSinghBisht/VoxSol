import type { InAppBrowser } from './in-app-browser';

/** What replaces the sign-in button. Region wins over the in-app guess. */
export type SignedOutEntry =
  | { readonly show: 'region' }
  | { readonly show: 'in-app'; readonly kind: 'android' | 'ios' }
  | { readonly show: 'sign-in' };

/**
 * A blocked region never offers sign-in. An in-app browser offers the way
 * out until the visitor chooses to continue. Anyone already signed in never
 * reaches this: the caller only asks for a signed-out visit.
 */
export function signedOutEntry(
  regionAllowed: boolean,
  kind: InAppBrowser,
  continued: boolean,
): SignedOutEntry {
  if (!regionAllowed) return { show: 'region' };
  if (kind !== 'none' && !continued) return { show: 'in-app', kind };
  return { show: 'sign-in' };
}
