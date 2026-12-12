/**
 * The AI allowance is not reachable from the app yet. Its screens (the ways
 * out and setup today; spending later) are not even mounted until this is
 * true: a Swig account at the derived address can be made by anyone, so the
 * screens must not appear for one before the feature is switched on. It
 * stays off until an outside review; turning it on is its own commit.
 */
export const ALLOWANCE_ENABLED: boolean = false;

/** The switch, for the one place that mounts the screens. */
export function allowanceShown(): boolean {
  return ALLOWANCE_ENABLED;
}
