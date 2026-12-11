import type { GateCode } from '../gate/constants';
import type { ExitAsk } from './exit-view';

/**
 * The four answers the gate report allows a screen to give. Anything that is
 * not "nothing there", "Solana is out of reach", or "this would fail" is our
 * fault, and the code is part of that sentence.
 */

const UNREACHABLE: ReadonlySet<GateCode> = new Set(['chain_unavailable', 'simulation_unavailable']);

const WOULD_FAIL: ReadonlySet<GateCode> = new Set([
  'simulation_failed',
  'state_changed',
  'fee_mismatch',
  'wrong_amount',
  'unexpected_lamports',
  'unexpected_tokens',
]);

export type RefusalKind = 'quiet' | 'chain' | 'wouldFail' | 'ours';

export function refusalKind(code: GateCode): RefusalKind {
  if (code === 'nothing_to_do') return 'quiet';
  if (UNREACHABLE.has(code)) return 'chain';
  if (WOULD_FAIL.has(code)) return 'wouldFail';
  return 'ours';
}

/** Stop alone does not move money. Home, and stop-and-home, do. */
export function movesMoney(ask: ExitAsk): boolean {
  return ask !== 'stop';
}
