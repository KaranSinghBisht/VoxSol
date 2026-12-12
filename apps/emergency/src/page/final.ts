import type { Check } from '../codes';
import type { Phase, Ready } from './model';

/**
 * The phase after the chosen node has called a signature final.
 * A refusal still carries the signature and that node: PublicNode may not have agreed.
 */
export function finalPhase(
  confirmed: Check<unknown>,
  ready: Pick<Ready, 'operation' | 'node'>,
  signature: string,
): Phase {
  if (confirmed.ok) {
    return { kind: 'settled', operation: ready.operation, signature, verdict: 'final' };
  }
  return { kind: 'refused', code: confirmed.code, signature, node: ready.node };
}
