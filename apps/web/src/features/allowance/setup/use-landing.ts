'use client';

import { isAddress } from '@solana/kit';
import { useEffect, useState } from 'react';
import { useBrowserChain } from '@/features/chain/chain-provider';
import { loadLanding } from './landing';
import { landingKey, landingNonce, shownLanding, watchLanding } from './landing-view';
import type { LandingView } from './screen';

/** Hidden until the first scan answers. A rescan keeps the previous answer up. */
export function useAllowanceLanding(userId: string, wallet: string): LandingView {
  const chain = useBrowserChain();
  const [nonce, setNonce] = useState(0);
  const [slot, setSlot] = useState<{ key: string; landing: LandingView } | null>(null);
  useEffect(
    () =>
      watchLanding(() => {
        setNonce(landingNonce());
      }),
    [],
  );
  useEffect(() => {
    if (!isAddress(wallet)) return;
    let live = true;
    const key = landingKey(userId, wallet, nonce);
    void loadLanding(chain, userId, wallet, () => live).then((next) => {
      if (live) setSlot({ key, landing: next });
    });
    return () => {
      live = false;
    };
  }, [chain, userId, wallet, nonce]);
  return shownLanding(wallet, `${userId}:${wallet}`, slot, nonce);
}
