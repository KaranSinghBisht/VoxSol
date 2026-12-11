/**
 * The AI allowance is not reachable from the app yet. Its screens (the ways
 * out today; setup and spending later) are not even mounted until this is
 * true: a Swig account at the derived address can be made by anyone, so
 * the screens must not appear for one before the feature is switched on.
 */
export const ALLOWANCE_ENABLED = false;

/** The switch, typed as a boolean, for the one place that mounts the screens. */
export function allowanceShown(): boolean {
  return ALLOWANCE_ENABLED;
}
