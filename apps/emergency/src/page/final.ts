import type { Check } from '../codes';
import type { Phase, Ready } from './model';

/**
 * The phase after the chosen node has called a signature final.
 * A refusal still carries the signature and that node: the second check may not have agreed.
 */
export function finalPhase(
  confirmed: Check<unknown>,
  ready: Pick<Ready, 'operation' | 'origin'>,
  signature: string,
): Phase {
  if (confirmed.ok) {
    return { kind: 'settled', operation: ready.operation, signature, verdict: 'final' };
  }
  return { kind: 'refused', code: confirmed.code, signature, node: ready.origin };
}

/** The phase after a submit that gave the page no signature to follow. */
export function refusedPhase(refused: {
  readonly code: string;
  readonly signature?: string;
}): Phase {
  const { code, signature } = refused;
  return signature === undefined ? { kind: 'refused', code } : { kind: 'refused', code, signature };
}
