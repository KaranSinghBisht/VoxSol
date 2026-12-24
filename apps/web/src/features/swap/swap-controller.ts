import type { Language } from '@voxsol/spoken-preview';
import type { SwapChoice } from './approval';
import { createSwapFlow, type SwapControllerDeps } from './swap-flow';
import { checkAgain } from './swap-follow';
import { offerWaiting, resumeSwaps, reviewWaiting } from './swap-resume';
import type { SwapState } from './swap-state';
import {
  approveSwap,
  canStart,
  cancelSwap,
  refresh,
  resetSwap,
  startSwap,
  type SignChecked,
} from './swap-steps';

export type { SwapControllerDeps } from './swap-flow';

/**
 * The whole swap flow for one wallet, as the send controller is for sends:
 * plan and quote on the server, bound, check and preview in this browser,
 * approve with the passkey, submit, and follow until this browser's own
 * RPC decides. A plain object without React, driven in tests by hand.
 */
export interface SwapController {
  readonly getState: () => SwapState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly resume: () => void;
  readonly start: (choice: SwapChoice, language: Language, requestId?: string) => void;
  readonly review: (language: Language) => void;
  /** Call straight from the tap: `sign` is called before anything is awaited. */
  readonly approve: (sign: SignChecked) => void;
  readonly cancel: () => void;
  readonly checkAgain: () => void;
  readonly reset: () => void;
  readonly dispose: () => void;
  readonly settled: (except?: string) => Promise<void>;
  readonly inFlight: () => readonly string[];
}

export function createSwapController(deps: SwapControllerDeps): SwapController {
  const flow = createSwapFlow(deps);
  return {
    getState: flow.state,
    subscribe: flow.subscribe,
    resume: () => {
      flow.track('open swaps', () => resumeSwaps(flow));
    },
    start: (choice, language, requestId) => {
      if (!canStart(flow.state())) return;
      flow.track('plan', async () => {
        await startSwap(flow, choice, language, requestId);
        await offerWaiting(flow);
      });
    },
    review: (language) => {
      flow.track('review', () => reviewWaiting(flow, language));
    },
    approve: (sign) => {
      approveSwap(flow, sign);
    },
    cancel: () => {
      cancelSwap(flow);
    },
    checkAgain: () => {
      checkAgain(flow, refresh);
    },
    reset: () => {
      resetSwap(flow);
    },
    dispose: () => {
      cancelSwap(flow);
      flow.close();
    },
    settled: flow.settled,
    inFlight: flow.inFlight,
  };
}
