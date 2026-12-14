/**
 * The AI allowance's switch. Its screens (setup, spending and the ways out)
 * are mounted only while this is true: a Swig account at the derived address
 * can be made by anyone, so the screens must not appear for one while the
 * feature is off. Switched on 14 Dec 2026 by the owner, after the AI review
 * (docs/reviews/2026-12-14-codex), for the invite-only beta. Setting it back
 * to false hides the screens and the routes again; the ways out work either
 * way through the emergency page.
 */
export const ALLOWANCE_ENABLED: boolean = true;

/** The switch, for the one place that mounts the screens. */
export function allowanceShown(): boolean {
  return ALLOWANCE_ENABLED;
}
