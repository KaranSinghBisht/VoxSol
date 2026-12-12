import { fail, pass, type Check } from '../codes';
import type { ChainStatus } from '../follow';

function isFinal(status: ChainStatus | null): boolean {
  return status !== null && status.seen === 'finalized' && !status.failed;
}

/**
 * A "final" sentence needs the chosen node and, when it is not PublicNode,
 * PublicNode as well. A missing or failed answer is not final.
 */
export function confirmFinalStatus(
  chosen: ChainStatus | null,
  second: ChainStatus | null | 'same',
): Check<true> {
  if (!isFinal(chosen)) return fail('unconfirmed');
  if (second === 'same') return pass(true);
  if (!isFinal(second)) return fail('unconfirmed');
  return pass(true);
}
