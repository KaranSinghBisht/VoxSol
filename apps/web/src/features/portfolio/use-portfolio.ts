'use client';

import { getAccessToken } from '@privy-io/react-auth';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '@/features/auth/api-call';
import { ok, unavailable, type ApiOutcome } from '@/features/auth/api-outcome';
import { useAutomaticRetry } from '@/features/auth/use-automatic-retry';
import type { CurrencyCode } from './currencies';
import type { Holdings } from './holdings';
import { readHoldingsResponse } from './holdings-response';

/**
 * - loading: no answer yet for this address and currency
 * - failed: the last request got no usable answer; 'retrying' while it is asked again
 * - signed-out: the server refused the session
 * - ready: holdings to show; 'refreshing' while newer ones are on the way
 */
export type PortfolioView =
  | { readonly state: 'loading' | 'failed' | 'retrying' | 'signed-out' }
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
  readonly outcome: ApiOutcome<Holdings>;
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
    const settle = (outcome: ApiOutcome<Holdings>) => {
      // An aborted request belongs to an address, currency or attempt that has moved on.
      if (controller.signal.aborted) return;
      setResult({ address, currency, attempt, outcome, updatedAt: Date.now() });
    };
    fetchHoldings(address, currency, controller.signal).then(settle, () => {
      settle(unavailable());
    });
    return () => {
      controller.abort();
    };
  }, [address, currency, attempt]);

  const refresh = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  const current = result?.address === address && result.currency === currency ? result : null;
  const latest = current?.attempt === attempt ? current.outcome : null;
  useAutomaticRetry(`${address} ${currency}`, latest, refresh);
  return { view: viewOf(current, attempt), refresh };
}

function viewOf(current: FetchResult | null, attempt: number): PortfolioView {
  if (current === null) return { state: 'loading' };
  // An answer for an earlier attempt means a newer request is under way.
  const superseded = current.attempt !== attempt;
  const { outcome } = current;
  switch (outcome.kind) {
    case 'signed-out':
      return { state: 'signed-out' };
    case 'unavailable':
      return { state: superseded ? 'retrying' : 'failed' };
    case 'ok':
      return {
        state: superseded ? 'refreshing' : 'ready',
        holdings: outcome.value,
        updatedAt: current.updatedAt,
      };
  }
}

/** The holdings from GET /api/portfolio, or why there are none to show. */
function fetchHoldings(
  address: string,
  currency: CurrencyCode,
  signal: AbortSignal,
): Promise<ApiOutcome<Holdings>> {
  const query = new URLSearchParams({ address, currency });
  return callApi(
    {
      path: `/api/portfolio?${query.toString()}`,
      signal,
      read: (body) => holdingsOutcome(body, currency),
    },
    { getToken: getAccessToken },
  );
}

/** A body that isn't holdings in the currency asked for shows the error state, not a broken page. */
function holdingsOutcome(body: unknown, currency: CurrencyCode): ApiOutcome<Holdings> {
  const holdings = readHoldingsResponse(body, currency);
  return holdings === null ? unavailable() : ok(holdings);
}
