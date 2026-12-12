import { SETTLED, followAllowance, type FollowHold } from '../gate/follow';
import type { Journal } from '../gate/journal';
import type { SentAllowance, AllowanceChain } from '../gate/types';
import type { ChainVerdict } from '@/features/send/send-follow-view';

type FollowChain = Pick<
  AllowanceChain,
  'getSignatureStatus' | 'getFinalizedPoint' | 'historyWindow'
>;

/** Poll until the signature can no longer change, or until the screen has gone away. */
export async function followUntilSettled(
  chain: FollowChain,
  sent: SentAllowance,
  journal: Pick<Journal, 'remove'>,
  wait: (ms: number) => Promise<void>,
  live: () => boolean,
  hold?: FollowHold,
): Promise<ChainVerdict | 'stopped'> {
  while (live()) {
    const look = await followAllowance(chain, sent, journal, undefined, hold);
    if (SETTLED.has(look.verdict)) return look.verdict;
    await wait(look.pollAfterMs ?? look.submitTimeoutMs);
  }
  return 'stopped';
}

export function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
