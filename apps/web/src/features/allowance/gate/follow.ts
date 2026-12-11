import { chainVerdict, type ChainVerdict } from '@/features/send/send-follow-view';
import { POLL_INTERVAL_MS, SUBMIT_TIMEOUT_MS } from '@/features/send/send-state';
import type { Journal } from './journal';
import { journalAnswer, type Delay } from './journal-wait';
import type { AllowanceChain, SentAllowance } from './types';

type FollowChain = Pick<
  AllowanceChain,
  'getSignatureStatus' | 'getFinalizedPoint' | 'historyWindow'
>;

/**
 * Nothing more can come of a signature with one of these verdicts. That
 * includes `unconfirmable`: it is too old to land, and only whether it
 * landed is unknown, which a fresh read of the account shows.
 */
export const SETTLED: ReadonlySet<ChainVerdict> = new Set([
  'final',
  'landed_failed',
  'never',
  'unconfirmable',
]);

export interface FollowResult {
  readonly verdict: ChainVerdict;
  readonly pollAfterMs: number | null;
  readonly submitTimeoutMs: number;
}

/**
 * One look at the signature in `sent`. Nothing is read from the journal.
 * When a journal is passed, a settled verdict removes that signature. A
 * delete that throws, or never answers, does not hide the verdict the chain
 * already gave: the row is removed on the next look instead.
 */
export async function followAllowance(
  chain: FollowChain,
  sent: SentAllowance,
  journal?: Pick<Journal, 'remove'>,
  delay?: Delay,
): Promise<FollowResult> {
  const verdict = await chainVerdict(chain, sent.signature, sent.lifeBound, true);
  if (SETTLED.has(verdict) && journal !== undefined) {
    await journalAnswer(() => journal.remove(sent.signature), delay);
  }
  return {
    verdict,
    pollAfterMs: SETTLED.has(verdict) ? null : POLL_INTERVAL_MS,
    submitTimeoutMs: SUBMIT_TIMEOUT_MS,
  };
}
