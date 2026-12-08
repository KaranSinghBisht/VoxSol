'use client';

import { getAccessToken } from '@privy-io/react-auth';
import type { Address } from '@solana/kit';
import { checkTransaction } from '@voxsol/solana/verify';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { BrowserChain } from '@/features/chain/browser-chain';
import { requestFreshBalances } from '@/features/portfolio/fresh-balances';
import { lifeBoundOn } from '@/features/send/life-bound';
import { browserSendLock } from '@/features/send/send-lock';
import type { SendSlot } from '@/features/send/send-slot';
import { createSwapApi } from './swap-api';
import { createSwapController, type SwapController } from './swap-controller';
import { pageSwapMemory, storageSwapMemory, type SwapMemory } from './swap-memory';
import type { SwapState } from './swap-state';

export interface SwapControllerOptions {
  readonly wallet: Address;
  readonly chain: BrowserChain;
  readonly slot: SendSlot<SwapController>;
}

function schedule(task: () => void, ms: number): () => void {
  const timer = setTimeout(task, ms);
  return () => {
    clearTimeout(timer);
  };
}

function swapMemory(): SwapMemory {
  try {
    return storageSwapMemory(window.localStorage);
  } catch {
    // Reading window.localStorage throws where site data is blocked.
    return pageSwapMemory();
  }
}

function makeController({ wallet, chain }: SwapControllerOptions): SwapController {
  return createSwapController({
    wallet,
    api: createSwapApi({ getToken: getAccessToken }, new AbortController().signal),
    check: (wire, approval) => checkTransaction(wire, approval, chain.check),
    lifeBound: lifeBoundOn(chain),
    simulationSlot: () => chain.simulationSlot(),
    readOracle: (minContextSlot) => chain.readOracle(minContextSlot),
    chain,
    now: Date.now,
    schedule,
    onFinalized: () => {
      requestFreshBalances(wallet);
    },
    memory: swapMemory(),
    lock: browserSendLock(),
  });
}

/**
 * The wallet's swap controller, from the slot the signed-in view holds,
 * wired to the page: the swap routes with the session's token, the check,
 * the oracle and the reads after signing on this browser's own RPC, the
 * real clock, fresh balances once a swap is final, and the signatures it
 * made in local storage. Each time the section opens on the form it asks
 * for open swaps, so a reload mid-swap picks it up.
 */
export function useSwapController(options: SwapControllerOptions): {
  readonly controller: SwapController;
  readonly state: SwapState;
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
