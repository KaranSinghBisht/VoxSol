import type { ApiOutcome } from './api-outcome';

/**
 * What VoxSol's server says about the signed-in user's session:
 * - checking: no answer yet for this user
 * - verified: the server accepts the session
 * - signed-out: the server refused it (on /api/me or any later call), or it
 *   names someone else
 * - unavailable: no usable answer; 'retrying' while it is asked again
 */
export type ServerSessionState =
  'checking' | 'verified' | 'signed-out' | 'unavailable' | 'retrying';

/** /api/me's answer for one user, on one attempt. */
export interface CheckResult {
  readonly userId: string;
  readonly attempt: number;
  readonly outcome: ApiOutcome<string>;
}

/**
 * The user whose session VoxSol's server has refused, after one more answer
 * from any of its API routes for `userId`: /api/me's check, or a later call
 * such as a portfolio refresh. A refusal is recorded; any other answer
 * leaves things as they were, so a later 200 can't undo a refusal. It lasts
 * for this sign-in: the session reports forget it when the user changes.
 */
export function refusedUserAfter(
  refusedUserId: string | null,
  userId: string,
  outcome: ApiOutcome<unknown>,
): string | null {
  return outcome.kind === 'signed-out' ? userId : refusedUserId;
}

/**
 * The session's state for `userId`, from every API answer about it: refused
 * as soon as any route refused it, whatever /api/me said before; otherwise
 * /api/me's check for this user and attempt. A check for another user, or
 * none yet, is still checking; an answer to an earlier attempt means a retry
 * is under way.
 */
export function sessionState(
  check: CheckResult | null,
  attempt: number,
  refusedUserId: string | null,
  userId: string,
): ServerSessionState {
  if (refusedUserId === userId) return 'signed-out';
  if (check?.userId !== userId) return 'checking';
  if (check.attempt !== attempt) return 'retrying';
  switch (check.outcome.kind) {
    case 'ok':
      return 'verified';
    case 'signed-out':
      return 'signed-out';
    case 'unavailable':
      return 'unavailable';
  }
}
