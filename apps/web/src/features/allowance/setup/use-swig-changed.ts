'use client';

import { useEffect, useState } from 'react';
import { useBrowserChain } from '@/features/chain/chain-provider';
import { setupPin } from './chain-pin';
import type { SetupState } from './model';
import { swigAsk, swigChanged } from './swig-changed';

/** Whether Swig's program has changed, read by this browser. The last answer stays until a new one. */
export function useSwigChanged(state: SetupState): boolean {
  const chain = useBrowserChain();
  const [changed, setChanged] = useState(false);
  const ask = swigAsk(state);
  useEffect(() => {
    if (ask === null) return;
    let live = true;
    void swigChanged(setupPin(chain)).then((now) => {
      if (live) setChanged(now);
    });
    return () => {
      live = false;
    };
  }, [chain, ask]);
  return changed;
}
