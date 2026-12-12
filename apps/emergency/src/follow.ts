/** What a signature is, for the words on the page. Pending is not done. */
export type Verdict = 'final' | 'failed' | 'pending' | 'expired';

export type ChainStatus =
  | { readonly seen: 'finalized'; readonly failed: boolean }
  | { readonly seen: 'pending' }
  | { readonly seen: 'absent'; readonly finalizedHeight: bigint };

/**
 * A signature the node has seen stays pending until it is finalized, even
 * when the blockhash can no longer land a new copy. Absent, past the last
 * valid block height, is expired: the node may still have forgotten a copy
 * that landed.
 */
export function verdictOf(status: ChainStatus, lastValidBlockHeight: bigint): Verdict {
  if (status.seen === 'finalized') return status.failed ? 'failed' : 'final';
  if (status.seen === 'pending') return 'pending';
  return status.finalizedHeight > lastValidBlockHeight ? 'expired' : 'pending';
}

const SETTLED: ReadonlySet<Verdict> = new Set(['final', 'failed', 'expired']);

/**
 * Asks until the signature is final, failed or expired. `wait` is the gap
 * the caller chooses. A read that returns null is not expired: the node
 * simply did not answer.
 */
export async function followUntilSettled(
  read: () => Promise<ChainStatus | null>,
  wait: () => Promise<void>,
  isStopped: () => boolean,
  lastValidBlockHeight: bigint,
): Promise<Verdict> {
  let verdict: Verdict = 'pending';
  while (!isStopped()) {
    const status = await read();
    if (status !== null) verdict = verdictOf(status, lastValidBlockHeight);
    if (SETTLED.has(verdict) || isStopped()) return verdict;
    await wait();
  }
  return verdict;
}
