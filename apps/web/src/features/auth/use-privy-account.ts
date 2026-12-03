'use client';

import { useCallback, useEffect, useState, type ComponentType } from 'react';
import type { PrivyAccountProps } from './privy-account';

type PrivyAccountComponent = ComponentType<PrivyAccountProps>;

/**
 * idle until wanted; then loading, and ready or failed. `retry` loads again
 * after a failure, and the status is 'retrying' while it does.
 */
export type PrivyAccountLoad =
  | {
      readonly status: 'idle' | 'loading' | 'failed' | 'retrying';
      readonly retry: () => void;
    }
  | {
      readonly status: 'ready';
      readonly Account: PrivyAccountComponent;
      readonly retry: () => void;
    };

interface Loaded {
  readonly attempt: number;
  /** Null when this attempt failed, such as a chunk that didn't download. */
  readonly Account: PrivyAccountComponent | null;
}

/**
 * Loads Privy and every screen that needs it, once `wanted` turns true. The
 * import below is the only way into privy-account.tsx, so the bundler puts
 * all of it, Privy included, in chunks of their own that a page fetches only
 * now. Next.js adds those script tags itself, and the CSP's 'strict-dynamic'
 * trusts scripts added by its nonce-carrying ones.
 */
export function usePrivyAccount(wanted: boolean): PrivyAccountLoad {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!wanted) return;
    let current = true;
    import('./privy-account').then(
      (module) => {
        if (current) setLoaded({ attempt, Account: module.PrivyAccount });
      },
      () => {
        if (current) setLoaded({ attempt, Account: null });
      },
    );
    return () => {
      current = false;
    };
  }, [wanted, attempt]);

  const retry = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  if (loaded?.Account) return { status: 'ready', Account: loaded.Account, retry };
  if (!wanted) return { status: 'idle', retry };
  if (loaded?.attempt === attempt) return { status: 'failed', retry };
  // Only a failure offers a retry, so a later attempt is one.
  return { status: attempt > 0 ? 'retrying' : 'loading', retry };
}
