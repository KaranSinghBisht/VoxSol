/** What the home page knows about who is signed in on this device. */
export interface HomeSignInState {
  /** This device's signed-in flag; null on the server and while hydrating. */
  readonly signedInBefore: boolean | null;
  /** "Sign in" was tapped, so the signed-out view is showing. */
  readonly requested: boolean;
  /** Privy's answer once it has started; null until then. */
  readonly privySignedIn: boolean | null;
}

/**
 * Whether the home page shows what it keeps for signed-out visitors, such as
 * the spoken example. Privy decides once it has an answer. Before that it
 * follows the view on screen: "Sign in" shows on a first visit or after a
 * tap, "Loading…" while the flag is unknown or says this device is signed
 * in, and a signed-in home is full enough without it. So the content stays
 * put while Privy loads after "Sign in", instead of leaving and coming back.
 */
export function showsSignedOutContent(state: HomeSignInState): boolean {
  if (state.privySignedIn !== null) return !state.privySignedIn;
  return state.requested || state.signedInBefore === false;
}
