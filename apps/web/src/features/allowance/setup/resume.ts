export type ResumeJournal = 'empty' | 'unresolved' | 'corrupt';
export type ResumeScan = 'nothing' | 'partial' | 'ready';
export type ResumeLanding = 'follow' | 'nothing' | 'halfway' | 'ready';

/**
 * The journal comes first. An unresolved or corrupt row is followed before
 * the scan is trusted, including when the scan would otherwise say ready.
 * A half-built allowance is not finished later: the landing is the exits.
 */
export function resumeLanding(journal: ResumeJournal, scan: ResumeScan): ResumeLanding {
  if (journal === 'unresolved' || journal === 'corrupt') return 'follow';
  if (scan === 'nothing') return 'nothing';
  if (scan === 'partial') return 'halfway';
  return 'ready';
}

/** No account of the user's is an invitation. A match is ready. Anything else is half built. */
export function scanLanding(ours: number, matched: boolean): ResumeScan {
  if (ours <= 0) return 'nothing';
  return matched ? 'ready' : 'partial';
}

export interface LandingAccount {
  readonly hasRoles: boolean;
  readonly hasMoney: boolean;
  readonly matches: boolean;
  /** This browser started it: the stored preset or a setup row names this config. */
  readonly started: boolean;
}

/**
 * Half-built is only an account this browser started. An account it did not
 * start is skipped, even when the chain shows roles or money. An empty
 * account is ignored either way. A match among the ones we started is ready.
 */
export function accountsLanding(accounts: readonly LandingAccount[]): ResumeScan {
  const ours = accounts.filter((account) => account.started);
  const occupied = ours.filter((account) => account.hasRoles || account.hasMoney);
  if (occupied.length === 0) return 'nothing';
  return occupied.every((account) => account.matches) ? 'ready' : 'partial';
}
