/** A link this row started: the backup email, or Google for email-first users. */
export type BackupFlow = 'email' | 'google';

export type BackupProblem = 'failed' | 'taken';

/** The user closed Privy's link modal: not a failure. */
const USER_CLOSED = 'exited_link_flow';
/** The email or Google account already belongs to another VoxSol user. */
const TAKEN = 'linked_to_another_user';

/**
 * What the backup row should say about a Privy link error. Privy reports
 * every link error to every listener, including a passkey that its MFA
 * screen failed to create, so the row only speaks for a flow it started
 * itself and for the same login method.
 */
export function backupLinkProblem(
  code: string,
  linkMethod: string,
  activeFlow: BackupFlow | null,
): BackupProblem | null {
  if (activeFlow === null || linkMethod !== activeFlow) return null;
  if (code === USER_CLOSED) return null;
  return code === TAKEN ? 'taken' : 'failed';
}

/** The Privy error code on a thrown error, or 'unknown_error' if it has none. */
export function privyErrorCodeOf(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'privyErrorCode' in error) {
    const code = error.privyErrorCode;
    if (typeof code === 'string') return code;
  }
  return 'unknown_error';
}
