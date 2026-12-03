/**
 * A Privy screen the backup row opened: for the email sign-in (linking a
 * backup email, or changing the email) or for linking Google.
 */
export type BackupFlow = 'email' | 'google';

export type BackupProblem = 'failed' | 'taken';

/**
 * - start: the row opened a flow
 * - error: Privy reported a link error, for every listener and any method
 * - success: Privy reported a link
 * - modal-closed: Privy's modal closed, or a flow failed before it opened
 */
export type BackupLinkEvent =
  | { readonly type: 'start'; readonly flow: BackupFlow }
  | { readonly type: 'error'; readonly code: string; readonly method: string }
  | { readonly type: 'success'; readonly method: string }
  | { readonly type: 'modal-closed' };

export interface BackupLinkState {
  /** The flow this row opened, while it lasts. */
  readonly flow: BackupFlow | null;
  /** What went wrong in it so far. Privy may still let the user fix it in the open modal. */
  readonly problem: BackupProblem | null;
  /** What the row shows: the problem of a flow that ended without success, once the modal closed. */
  readonly alert: BackupProblem | null;
}

export const BACKUP_LINK_IDLE: BackupLinkState = { flow: null, problem: null, alert: null };

/** The user closed Privy's link modal: the flow ends, and that alone is no failure. */
const USER_CLOSED = 'exited_link_flow';
/** The email or Google account already belongs to another VoxSol user. */
const TAKEN = 'linked_to_another_user';

/**
 * The backup row's link flow. Privy keeps its modal open after a mistyped
 * email code and reports the error at once, then reports the link if the
 * next code is right, so an error doesn't end the flow: it is held until the
 * flow ends. Closing the modal ends it, and only then, with Privy's modal
 * gone, does a held problem become the row's alert. A success for the email
 * or Google clears everything. Privy sends every link error to every
 * listener, including passkey errors from its MFA screen, so errors count
 * only for the method of the flow this row opened.
 */
export function backupLinkReducer(state: BackupLinkState, event: BackupLinkEvent): BackupLinkState {
  switch (event.type) {
    case 'start':
      return { flow: event.flow, problem: null, alert: null };
    case 'error':
      return onError(state, event.code, event.method);
    case 'success':
      return isBackupFlow(event.method) ? BACKUP_LINK_IDLE : state;
    case 'modal-closed':
      return { flow: null, problem: null, alert: state.problem ?? state.alert };
  }
}

function onError(state: BackupLinkState, code: string, method: string): BackupLinkState {
  if (state.flow === null || method !== state.flow) return state;
  // Ended without success: the problem waits for the modal to close.
  if (code === USER_CLOSED) return { ...state, flow: null };
  return { ...state, problem: code === TAKEN ? 'taken' : 'failed' };
}

function isBackupFlow(method: string): method is BackupFlow {
  return method === 'email' || method === 'google';
}

/** The Privy error code on a thrown error, or 'unknown_error' if it has none. */
export function privyErrorCodeOf(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'privyErrorCode' in error) {
    const code = error.privyErrorCode;
    if (typeof code === 'string') return code;
  }
  return 'unknown_error';
}
