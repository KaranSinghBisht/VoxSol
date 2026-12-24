export type ResumeJournal = 'empty' | 'unresolved' | 'corrupt';
export type ResumeScan = 'nothing' | 'partial' | 'stopped' | 'ready';
export type ResumeLanding = 'follow' | 'nothing' | 'halfway' | 'stopped' | 'ready';
/** What the setup card knows: `hidden` until the first scan answers, `quiet` when it failed. */
export type LandingView = ResumeLanding | 'hidden' | 'quiet';

/**
 * The journal comes first. An unresolved or corrupt row is followed before
 * the scan is trusted, including when the scan would otherwise say ready.
 * A half-built allowance is not finished later: the landing is the exits.
 */
export function resumeLanding(journal: ResumeJournal, scan: ResumeScan): ResumeLanding {
  if (journal === 'unresolved' || journal === 'corrupt') return 'follow';
  return scan === 'partial' ? 'halfway' : scan;
}

export interface LandingAccount {
  readonly hasRoles: boolean;
  readonly hasMoney: boolean;
  readonly matches: boolean;
  /** The AI had a permission, and has none now: the person stopped it. */
  readonly stopped: boolean;
  /** This browser started it: the stored preset or a setup row names this config. */
  readonly started: boolean;
}

/**
 * Half-built is only an account this browser started. An account it did not
 * start is skipped, even when the chain shows roles or money. An empty
 * account is ignored either way. A match among the ones we started is ready.
 * One that was stopped with money still in it is not half-built: the exit
 * card brings that home.
 */
export function accountsLanding(accounts: readonly LandingAccount[]): ResumeScan {
  const ours = accounts.filter((account) => account.started);
  const occupied = ours.filter((account) => account.hasRoles || account.hasMoney);
  if (occupied.length === 0) return 'nothing';
  if (occupied.every((account) => account.matches)) return 'ready';
  return occupied.every((account) => account.matches || account.stopped) ? 'stopped' : 'partial';
}
