import { createStateFlow, type StateFlow } from '@/features/send/send-flow';
import type { SendLock } from '@/features/send/send-lock';
import type { PrepareSwapDeps } from './prepare-swap';
import type { SwapApi } from './swap-api';
import type { SwapMemory } from './swap-memory';
import {
  IDLE,
  type ConfirmView,
  type Following,
  type PreparedSwap,
  type SwapState,
} from './swap-state';
import type { SwapChainReads } from './swap-verdict';

/** Everything the swap controller needs from the page, injected so tests drive it by hand. */
export interface SwapControllerDeps extends PrepareSwapDeps {
  readonly api: SwapApi;
  /** This browser's own RPC, the only thing that decides a signed swap's outcome. */
  readonly chain: SwapChainReads;
  readonly schedule: (task: () => void, ms: number) => () => void;
  /** Told once a swap is final, so the portfolio reads fresh balances. */
  readonly onFinalized: () => void;
  readonly memory: SwapMemory;
  /** Takes turns with this browser's other tabs on a proposal's signed swap. */
  readonly lock: SendLock;
}

export type SwapFlow = StateFlow<SwapState, SwapControllerDeps>;

export function createSwapFlow(deps: SwapControllerDeps): SwapFlow {
  return createStateFlow(deps, IDLE);
}

/** Asks for a fresh quote and a new tap (swap-steps.ts). */
export type Refresh = (flow: SwapFlow, swap: PreparedSwap) => void;

export interface FollowStep {
  readonly view: ConfirmView;
  readonly follow: Following;
}
