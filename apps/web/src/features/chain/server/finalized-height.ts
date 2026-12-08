import 'server-only';
import { describeError } from '@/observability/error-detail';
import type { ServerLog } from '@/observability/server-log';

/**
 * The finalized block height on the server's RPC, for the one-action-in-
 * flight test (@voxsol/db actionInFlight and claimProposal): an action whose
 * claimed transaction's last valid height is below it can never land and no
 * longer blocks the user's next one. Null when the RPC gives none: the test
 * then counts every submitted action, as before it took a height.
 */
export async function finalizedHeightOn(
  chain: { finalizedPoint(): Promise<{ readonly height: bigint }> },
  log: ServerLog,
  step: string,
): Promise<bigint | null> {
  try {
    return (await chain.finalizedPoint()).height;
  } catch (error) {
    log('chain.height_unavailable', { step, error: describeError(error) });
    return null;
  }
}
