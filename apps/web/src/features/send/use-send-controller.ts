'use client';

import { getAccessToken } from '@privy-io/react-auth';
import type { Address } from '@solana/kit';
import { checkTransaction } from '@voxsol/solana/verify';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { BrowserChain } from '@/features/chain/browser-chain';
import { requestFreshBalances } from '@/features/portfolio/fresh-balances';
import { lifeBoundOn } from './life-bound';
import { createSendApi } from './send-api';
import { createSendController, type SendController } from './send-controller';
import { browserSendLock } from './send-lock';
import type { SendSlot } from './send-slot';
import type { SendState } from './send-state';
import { pageSignedMemory, storageSignedMemory, type SignedMemory } from './signed-memory';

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

/** Local storage, or this page's memory where the browser blocks it. */
function signedMemory(): SignedMemory {
  try {
    return storageSignedMemory(window.localStorage);
  } catch {
    // Reading window.localStorage throws where site data is blocked.
    return pageSignedMemory();
  }
}

function makeController({ wallet, chain }: SendControllerOptions): SendController {
  return createSendController({
    wallet,
    api: createSendApi({ getToken: getAccessToken }, new AbortController().signal),
    check: (wire, approval) => checkTransaction(wire, approval, chain.check),
    lifeBound: lifeBoundOn(chain),
    chain,
    now: Date.now,
    schedule,
    onFinalized: () => {
      requestFreshBalances(wallet);
    },
    signed: signedMemory(),
    lock: browserSendLock(),
  });
}

/**
 * The wallet's send controller, from the slot the signed-in view holds
 * (made here the first time Send opens), wired to the page: the send
 * routes with the session's token, checkTransaction and the reads after
 * signing on this browser's own RPC, the real clock and timers, fresh
 * balances for the portfolio once a send is final, and the signatures it
 * made in local storage. Leaving the section keeps it; the signed-in view
 * disposes it when the wallet changes. Each time the section opens on the
 * form, it asks for open sends, so a reload mid-send picks the send up.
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
  useEffect(() => {
    controller.resume();
  }, [controller]);
  return { controller, state };
}
