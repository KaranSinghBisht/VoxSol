'use client';

import type { Locale } from 'next-intl';
import { useCallback, useEffect, useState, type ComponentType } from 'react';
import { withAllWords } from '@/i18n/all-words';
import { whenIdle, whenLoaded } from '@/ui/when-idle';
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
 * Privy and every screen that needs it, with the words they read. The import
 * below is the only way into privy-account.tsx, so the bundler puts all of
 * it, Privy included, in chunks of their own that a page fetches only when
 * this is called. Next.js adds those script tags itself, and the CSP's
 * 'strict-dynamic' trusts scripts added by its nonce-carrying ones.
 */
function loadPrivyAccount(locale: Locale): Promise<PrivyAccountComponent> {
  // The bundler drops what follows from the server's copy: 14 MB that never runs there.
  if (typeof window === 'undefined') return Promise.reject(new Error('Privy runs in a browser.'));
  return withAllWords(locale, () =>
    import('./privy-account').then((module) => module.PrivyAccount),
  );
}

/** What some browsers say of the connection. */
interface Connection {
  readonly saveData?: boolean;
  readonly effectiveType?: string;
}

/** Whether this visitor asked their browser to spare their data, or has a connection too slow to share. */
function sparesData(): boolean {
  const { connection } = navigator as Navigator & { readonly connection?: Connection };
  return connection?.saveData === true || /2g$/.test(connection?.effectiveType ?? '');
}

/**
 * Fetches what "Sign in" needs while the visitor is still reading, so that a
 * tap opens the login instead of starting a download of half a megabyte. It
 * only fetches VoxSol's own files: Privy hears of nobody before that tap.
 */
export function usePrivyAhead(locale: Locale, likely: boolean): void {
  useEffect(() => {
    if (!likely || sparesData()) return undefined;
    let cancel: (() => void) | null = null;
    const forget = whenLoaded(() => {
      cancel = whenIdle(() => {
        // The tap itself loads it again, and says so if that fails.
        loadPrivyAccount(locale).catch(() => undefined);
      }, 4000);
    });
    return () => {
      forget();
      cancel?.();
    };
  }, [locale, likely]);
}

/** Loads Privy and every screen that needs it, once `wanted` turns true. */
export function usePrivyAccount(wanted: boolean, locale: Locale): PrivyAccountLoad {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!wanted) return;
    let current = true;
    loadPrivyAccount(locale).then(
      (Account) => {
        if (current) setLoaded({ attempt, Account });
      },
      () => {
        if (current) setLoaded({ attempt, Account: null });
      },
    );
    return () => {
      current = false;
    };
  }, [wanted, attempt, locale]);

  const retry = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  if (loaded?.Account) return { status: 'ready', Account: loaded.Account, retry };
  if (!wanted) return { status: 'idle', retry };
  if (loaded?.attempt === attempt) return { status: 'failed', retry };
  // Only a failure offers a retry, so a later attempt is one.
  return { status: attempt > 0 ? 'retrying' : 'loading', retry };
}
