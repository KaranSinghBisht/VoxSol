'use client';

import { getAccessToken } from '@privy-io/react-auth';
import { useCallback, useEffect, useState } from 'react';
import type { CurrencyCode } from './currencies';
import type { Holdings } from './holdings';
import { readHoldingsResponse } from './holdings-response';

/**
 * - loading: no answer yet for this address and currency
 * - failed: the last request failed; 'retrying' while it is asked again
 * - ready: holdings to show; 'refreshing' while newer ones are on the way
 */
export type PortfolioView =
  | { readonly state: 'loading' | 'failed' | 'retrying' }
  | {
      readonly state: 'ready' | 'refreshing';
      readonly holdings: Holdings;
      /** When the holdings arrived, in milliseconds since the epoch. */
      readonly updatedAt: number;
    };

export interface Portfolio {
  readonly view: PortfolioView;
  /** Asks again: a refresh after an answer, a retry after a failure. */
  readonly refresh: () => void;
}

interface FetchResult {
  readonly address: string;
  readonly currency: CurrencyCode;
  readonly attempt: number;
  /** Null when the request failed. */
  readonly holdings: Holdings | null;
  readonly updatedAt: number;
}

/**
 * The wallet's holdings in a currency, from VoxSol's server: asked for once
 * per address and currency, and again on each refresh. A new question aborts
 * the one before it, and an answer counts only for the address, currency and
 * attempt it was asked for, so a slow answer can't land on the wrong one.
 */
export function usePortfolio(address: string, currency: CurrencyCode): Portfolio {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<FetchResult | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const settle = (holdings: Holdings | null) => {
      // An aborted request belongs to an address, currency or attempt that has moved on.
      if (controller.signal.aborted) return;
      setResult({ address, currency, attempt, holdings, updatedAt: Date.now() });
    };
    fetchHoldings(address, currency, controller.signal).then(settle, () => {
      settle(null);
    });
    return () => {
      controller.abort();
    };
  }, [address, currency, attempt]);

  const refresh = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  return { view: viewOf(result, address, currency, attempt), refresh };
}

function viewOf(
  result: FetchResult | null,
  address: string,
  currency: CurrencyCode,
  attempt: number,
): PortfolioView {
  if (result?.address !== address || result.currency !== currency) return { state: 'loading' };
  // An answer for an earlier attempt means a newer request is under way.
  const superseded = result.attempt !== attempt;
  if (result.holdings === null) return { state: superseded ? 'retrying' : 'failed' };
  return {
    state: superseded ? 'refreshing' : 'ready',
    holdings: result.holdings,
    updatedAt: result.updatedAt,
  };
}

/** The holdings from GET /api/portfolio, or null if the server refused or sent something else. */
async function fetchHoldings(
  address: string,
  currency: CurrencyCode,
  signal: AbortSignal,
): Promise<Holdings | null> {
  // Privy's module-level getAccessToken is stable across renders and
  // refreshes the token when it is about to expire.
  const token = await getAccessToken();
  if (token === null) return null;

  const query = new URLSearchParams({ address, currency });
  const response = await fetch(`/api/portfolio?${query.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
    signal,
  });
  if (!response.ok) return null;
  return readHoldingsResponse(await response.json(), currency);
}
