'use client';

import { getAccessToken } from '@privy-io/react-auth';
import type { Address } from '@solana/kit';
import type { Language } from '@voxsol/spoken-preview';
import { checkTransaction } from '@voxsol/solana/verify';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { BrowserChain } from '@/features/chain/browser-chain';
import { requestFreshBalances } from '@/features/portfolio/fresh-balances';
import { createSendApi } from './send-api';
import { createSendController, type SendController } from './send-controller';
import type { SendState } from './send-state';

export interface SendControllerOptions {
  /** The Privy session's wallet in this browser. */
  readonly wallet: Address;
  /** The verified book's change number. A new one remounts the section, with a new controller. */
  readonly bookChange: number;
  readonly language: Language;
  /** This browser's own Solana connection (features/chain), for the check. */
  readonly chain: BrowserChain;
}

function schedule(task: () => void, ms: number): () => void {
  const timer = setTimeout(task, ms);
  return () => {
    clearTimeout(timer);
  };
}

/**
 * The send controller for one wallet and book, wired to the page: the send
 * routes with the session's token, checkTransaction on this browser's own
 * RPC connection, the real clock and timers, and fresh balances for the
 * portfolio once a send is final. The signer is handed to approve() at the
 * tap, so the controller always signs with the current one.
 */
export function useSendController(options: SendControllerOptions): {
  readonly controller: SendController;
  readonly state: SendState;
} {
  const [controller] = useState(() =>
    createSendController({
      wallet: options.wallet,
      bookChange: options.bookChange,
      language: options.language,
      api: createSendApi({ getToken: getAccessToken }, new AbortController().signal),
      check: (wire, approval) => checkTransaction(wire, approval, options.chain.check),
      now: Date.now,
      schedule,
      onFinalized: () => {
        requestFreshBalances(options.wallet);
      },
    }),
  );
  useEffect(
    () => () => {
      controller.dispose();
    },
    [controller],
  );
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );
  return { controller, state };
}
