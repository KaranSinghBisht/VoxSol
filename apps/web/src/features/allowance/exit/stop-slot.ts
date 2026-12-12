import type { ChainVerdict } from '@/features/send/send-follow-view';
import type { FollowResult } from '../gate/follow';
import type { AllowanceChain, SentAllowance } from '../gate/types';

/** What the exit's own follow answers: the gate's follow, and the slot a stop was settled at. */
export type ExitFollow = FollowResult & {
  /** The context slot of the status that showed a stop settled. Null for anything else. */
  readonly slot: bigint | null;
};

/**
 * The slot at which a stop's settled status was read, so the fee float's
 * balance is never believed from an older read. Only a stop needs it, so
 * only a stop asks the chain again: pays, trades and setup follow as before.
 */
export async function stopSlotOf(
  chain: Pick<AllowanceChain, 'getSignatureStatus'>,
  sent: SentAllowance,
  verdict: ChainVerdict,
): Promise<bigint | null> {
  const stop = sent.operation === 'stop' || sent.operation === 'stop_and_home';
  if (!stop || (verdict !== 'final' && verdict !== 'landed_failed')) return null;
  try {
    const status = await chain.getSignatureStatus(sent.signature);
    return status.ok ? status.value.contextSlot : null;
  } catch {
    return null;
  }
}
