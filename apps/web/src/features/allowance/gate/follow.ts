import { moneyMoved } from '@/features/portfolio/money-moved';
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

/** `keep` leaves the journal row. `drop` removes it. Only a final pay or trade asks. */
export type FollowHold = (sent: SentAllowance) => Promise<'keep' | 'drop'>;

/**
 * One look at the signature in `sent`. Nothing is read from the journal.
 * When a journal is passed, a settled verdict removes that signature, unless
 * a final pay or trade is still unproven: then `hold` returns `keep` and the
 * row stays for the next visit. A delete that throws does not hide the verdict.
 * Setup, spending and the exits all look here, so this is where the balances
 * card hears that the allowance's money has moved.
 */
async function keepRow(
  sent: SentAllowance,
  verdict: ChainVerdict,
  hold?: FollowHold,
): Promise<boolean> {
  const spend = sent.operation === 'pay' || sent.operation === 'trade';
  if (verdict !== 'final' || !spend || hold === undefined) return false;
  return (await hold(sent)) === 'keep';
}

export async function followAllowance(
  chain: FollowChain,
  sent: SentAllowance,
  journal?: Pick<Journal, 'remove'>,
  delay?: Delay,
  hold?: FollowHold,
): Promise<FollowResult> {
  const verdict = await chainVerdict(chain, sent.signature, sent.lifeBound, true);
  if (verdict === 'final') moneyMoved();
  const settled = SETTLED.has(verdict) && journal !== undefined;
  if (settled && !(await keepRow(sent, verdict, hold))) {
    await journalAnswer(() => journal.remove(sent.signature), delay);
  }
  return {
    verdict,
    pollAfterMs: SETTLED.has(verdict) ? null : POLL_INTERVAL_MS,
    submitTimeoutMs: SUBMIT_TIMEOUT_MS,
  };
}
