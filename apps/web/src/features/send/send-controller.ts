import type { CheckedTransaction } from '@voxsol/solana/verify';
import type { Signed } from '@/features/signing/sign-steps';
import type { SendChoice } from './approval';
import { createFlow, type SendControllerDeps } from './send-flow';
import type { SendState } from './send-state';
import {
  approveSend,
  canStart,
  cancelSend,
  checkAgain,
  refresh,
  resetSend,
  startSend,
  type StartContext,
} from './send-steps';

export type { SendControllerDeps } from './send-flow';
export type { StartContext } from './send-steps';

/**
 * useSigner's signCheckedTransaction: the passkey prompt, the signature,
 * and confirmSignedTransaction on what comes back.
 */
export type SignChecked = (checked: CheckedTransaction) => Promise<Signed<string>>;

/**
 * The whole send flow for one wallet: plan on the server, check and
 * preview in this browser, approve with the passkey, submit, and follow
 * the send until this browser's own RPC decides. It lives above the
 * section switch (send-slot.ts), so leaving Send keeps a send in progress.
 * A plain object with no React in it: tests drive every path with stand-in
 * routes, checker, signer, chain and timers. Its states are in send-state.ts.
 */
export interface SendController {
  readonly getState: () => SendState;
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * Plans a send for the user's choice (from the form or a command), with
   * the book's change number and the page's language as they are now.
   */
  readonly start: (choice: SendChoice, context: StartContext) => void;
  /**
   * The approval sheet's Approve, given the signer as it is at the tap.
   * Call it straight from the tap: `sign` is called before anything is
   * awaited, so the passkey prompt opens within it.
   */
  readonly approve: (sign: SignChecked) => void;
  /** Calls the send off before signing. */
  readonly cancel: () => void;
  /** After "still confirming": ask again. */
  readonly checkAgain: () => void;
  /** Back to the form after an outcome. */
  readonly reset: () => void;
  /**
   * The section is gone: a send not yet signed is called off (and its
   * proposal cancelled on the server); every timer and late answer is
   * dropped. A send already signed is left to the server, which settles it.
   */
  readonly dispose: () => void;
}

export function createSendController(deps: SendControllerDeps): SendController {
  const flow = createFlow(deps);
  return {
    getState: flow.state,
    subscribe: flow.subscribe,
    start: (choice, context) => {
      if (canStart(flow.state())) void startSend(flow, choice, context);
    },
    approve: (sign) => {
      approveSend(flow, sign);
    },
    cancel: () => {
      cancelSend(flow);
    },
    checkAgain: () => {
      checkAgain(flow, refresh);
    },
    reset: () => {
      resetSend(flow);
    },
    dispose: () => {
      cancelSend(flow);
      flow.close();
    },
  };
}
