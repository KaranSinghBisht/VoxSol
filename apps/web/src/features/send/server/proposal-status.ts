import 'server-only';
import { SEND_FAILURES, type SendError, type SendFailure, type SendStatusJson } from '../contract';
import type { StoredSend } from './deps';

/** A stored failure code as the contract names it; one this version doesn't know is `other`. */
export function failureOf(code: string | null): SendFailure {
  const known = SEND_FAILURES.find((failure) => failure === code);
  return known ?? 'other';
}

/**
 * Where a send stands, as GET /api/sends/{id} answers. The database marks
 * an overdue pending proposal expired only on its next write, so a pending
 * one past its time is reported as expired here.
 */
export function statusOf(proposal: StoredSend, now: number): SendStatusJson {
  const overdue = proposal.status === 'pending' && proposal.expiresAt.getTime() <= now;
  return {
    status: overdue ? 'expired' : proposal.status,
    signature: proposal.transactionSignature,
    failure: proposal.status === 'failed' ? failureOf(proposal.failureCode) : null,
  };
}

/** Why a proposal can't take a new transaction or a first submit: not pending, or past its time. */
export function notOpen(proposal: StoredSend, now: number): SendError | null {
  if (proposal.status === 'expired') return 'expired';
  if (proposal.status !== 'pending') return 'not_pending';
  return proposal.expiresAt.getTime() <= now ? 'expired' : null;
}

/** True once a transaction was claimed for it: a later submit reports and sends nothing. */
export function wasClaimed(proposal: StoredSend): boolean {
  if (proposal.status === 'submitted' || proposal.status === 'finalized') return true;
  return proposal.status === 'failed' && proposal.transactionSignature !== null;
}
