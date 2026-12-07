import type { BrowserChain } from '@/features/chain/browser-chain';
import { LIFE_LAG_BLOCKS } from './send-state';

/**
 * The bound on a checked transaction's life, on this browser's own RPC:
 * the newest blockhash's last valid height, read from a node at least as
 * far along as the check's simulation (minContextSlot), so a node behind
 * the one that simulated can't give a lower bound; plus LIFE_LAG_BLOCKS,
 * now only a margin. Null when the RPC gave no usable answer.
 */
export function lifeBoundOn(
  chain: Pick<BrowserChain, 'getLatestBlockhash' | 'simulationSlot'>,
): () => Promise<bigint | null> {
  return async () => {
    const latest = await chain.getLatestBlockhash(chain.simulationSlot() ?? undefined);
    return latest.ok ? latest.value.lastValidBlockHeight + LIFE_LAG_BLOCKS : null;
  };
}
