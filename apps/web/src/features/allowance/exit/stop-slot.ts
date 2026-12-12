import type { ChainVerdict } from '@/features/send/send-follow-view';
import type { FollowResult } from '../gate/follow';
import type { AllowanceChain, SentAllowance } from '../gate/types';

/** What the exit's own follow answers: the gate's follow, and the slot a stop or a sweep settled at. */
export type ExitFollow = FollowResult & {
  /** The context slot of the status that showed a stop or a sweep settled. Null for anything else. */
  readonly slot: bigint | null;
};

function settledWatch(sent: SentAllowance, verdict: ChainVerdict): boolean {
  const watched =
    sent.operation === 'stop' || sent.operation === 'stop_and_home' || sent.operation === 'sweep';
  return watched && (verdict === 'final' || verdict === 'landed_failed');
}

/**
 * The slot at which a stop or a sweep's settled status was read, so a later
 * balance is never believed from an older read. Pays, trades and setup follow
 * as before, and an unsettled sweep does not ask the chain again.
 */
export async function stopSlotOf(
  chain: Pick<AllowanceChain, 'getSignatureStatus'>,
  sent: SentAllowance,
  verdict: ChainVerdict,
): Promise<bigint | null> {
  if (!settledWatch(sent, verdict)) return null;
  try {
    const status = await chain.getSignatureStatus(sent.signature);
    return status.ok ? status.value.contextSlot : null;
  } catch {
    return null;
  }
}
