/** First-party, on this device only. It holds no token: Privy keeps the session itself. */
const SIGNED_IN_KEY = 'voxsol.signedIn';

/**
 * Whether someone signed in on this device and hasn't signed out since, so
 * the home page should start Privy at once instead of waiting for "Sign in".
 * Only a hint for what to load: Privy alone decides who is signed in.
 *
 * Storage can be blocked (private browsing, strict privacy settings), so
 * every access is guarded. Without storage, every visit starts signed out
 * and Privy loads when "Sign in" is tapped.
 */
export function readSignedInFlag(): boolean {
  try {
    return window.localStorage.getItem(SIGNED_IN_KEY) === '1';
  } catch {
    // Storage is blocked: treat this as a first visit.
    return false;
  }
}

/** Records Privy's answer: set after a sign-in, cleared after a sign-out or an expired session. */
export function rememberSignedIn(signedIn: boolean): void {
  try {
    if (signedIn) window.localStorage.setItem(SIGNED_IN_KEY, '1');
    else window.localStorage.removeItem(SIGNED_IN_KEY);
  } catch {
    // Storage is blocked or full: the next visit starts signed out, and
    // Privy loads when "Sign in" is tapped.
  }
}
