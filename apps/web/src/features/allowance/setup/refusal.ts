const LANDED = new Set(['step_not_landed', 'already_sent', 'unresolved_journal', 'corrupt']);

/**
 * A passing error: the step can be asked again. The lock was busy, the
 * permit was stale, or the chain could not be read, and nothing was sent.
 */
const PASSING = new Set([
  'busy',
  'locks_unavailable',
  'chain_unavailable',
  'stale',
  'pin_mismatch',
  'journal_failed',
  'not_checked',
  'changed_after_signing',
  'simulation_unavailable',
  'simulation_failed',
]);

/**
 * Retry when this step did not move. Show the exits when it may have
 * landed, or when the account is not the one this step needs. At the first
 * step only `step_not_landed` (and a signature that may already be out)
 * shows the exits.
 */
export function refusalScreen(step: number, code: string): 'retry' | 'exits' {
  if (LANDED.has(code)) return 'exits';
  if (step === 0 || PASSING.has(code)) return 'retry';
  return 'exits';
}
