'use client';

import { getAccessToken } from '@privy-io/react-auth';
import type { Address } from '@solana/kit';
import { checkTransaction } from '@voxsol/solana/verify';
import { useState, useSyncExternalStore } from 'react';
import type { BrowserChain } from '@/features/chain/browser-chain';
import { requestFreshBalances } from '@/features/portfolio/fresh-balances';
import { createSendApi } from './send-api';
import { createSendController, type SendController } from './send-controller';
import type { SendSlot } from './send-slot';
import { LIFE_LAG_BLOCKS, type SendState } from './send-state';

export interface SendControllerOptions {
  /** The Privy session's wallet in this browser. The slot belongs to it. */
  readonly wallet: Address;
  /** This browser's own Solana connection (features/chain), for the check and after signing. */
  readonly chain: BrowserChain;
  /** Held by the signed-in view, above the section switch, for this wallet. */
  readonly slot: SendSlot<SendController>;
}

function schedule(task: () => void, ms: number): () => void {
  const timer = setTimeout(task, ms);
  return () => {
    clearTimeout(timer);
  };
}

function makeController({ wallet, chain }: SendControllerOptions): SendController {
  return createSendController({
    wallet,
    api: createSendApi({ getToken: getAccessToken }, new AbortController().signal),
    check: (wire, approval) => checkTransaction(wire, approval, chain.check),
    lifeBound: async () => {
      const latest = await chain.getLatestBlockhash();
      return latest.ok ? latest.value.lastValidBlockHeight + LIFE_LAG_BLOCKS : null;
    },
    chain: {
      signatureStatus: (signature) => chain.getSignatureStatus(signature),
      finalizedHeight: () => chain.getFinalizedBlockHeight(),
    },
    now: Date.now,
    schedule,
    onFinalized: () => {
      requestFreshBalances(wallet);
    },
  });
}

/**
 * The wallet's send controller, from the slot the signed-in view holds
 * (made here the first time Send opens), wired to the page: the send
 * routes with the session's token, checkTransaction and the reads after
 * signing on this browser's own RPC, the real clock and timers, and fresh
 * balances for the portfolio once a send is final. Leaving the section
 * keeps it; the signed-in view disposes it when the wallet changes.
 */
export function useSendController(options: SendControllerOptions): {
  readonly controller: SendController;
  readonly state: SendState;
} {
  const [controller] = useState(() => options.slot.obtain(() => makeController(options)));
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );
  return { controller, state };
}
