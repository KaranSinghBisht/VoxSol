'use client';

import { getAccessToken } from '@privy-io/react-auth';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '@/features/auth/api-call';
import { ok, unavailable, type ApiOutcome } from '@/features/auth/api-outcome';
import { useSessionReports } from '@/features/auth/session-reports';
import { useAutomaticRetry } from '@/features/auth/use-automatic-retry';
import type { CurrencyCode } from './currencies';
import type { Holdings } from './holdings';
import { readHoldingsResponse } from './holdings-response';
import {
  currentOutcome,
  NO_ANSWERS,
  portfolioView,
  recordAnswer,
  requestKey,
  type PortfolioMemory,
  type PortfolioView,
} from './portfolio-view';

export interface Portfolio {
  readonly view: PortfolioView;
  /** Asks again: a refresh after an answer, a retry after a failure. */
  readonly refresh: () => void;
}

/**
 * The wallet's holdings in a currency, from VoxSol's server: asked for once
 * per address and currency, and again on each refresh. A new question aborts
 * the one before it, and an answer counts only for the address, currency and
 * attempt it was asked for, so a slow answer can't land on the wrong one.
 * Every answer goes to the session reports too, so a refused session shows
 * in the session panel, with "Sign in again".
 */
export function usePortfolio(userId: string, address: string, currency: CurrencyCode): Portfolio {
  const { report } = useSessionReports();
  const [attempt, setAttempt] = useState(0);
  const [memory, setMemory] = useState<PortfolioMemory>(NO_ANSWERS);

  useEffect(() => {
    const controller = new AbortController();
    const key = requestKey(address, currency);
    const settle = (outcome: ApiOutcome<Holdings>) => {
      // An aborted request belongs to an address, currency or attempt that has moved on.
      if (controller.signal.aborted) return;
      const at = Date.now();
      setMemory((current) => recordAnswer(current, { key, attempt, outcome, at }));
      report(userId, outcome);
    };
    fetchHoldings(address, currency, controller.signal).then(settle, () => {
      settle(unavailable());
    });
    return () => {
      controller.abort();
    };
  }, [userId, address, currency, attempt, report]);

  const refresh = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  const key = requestKey(address, currency);
  useAutomaticRetry(key, currentOutcome(memory, key, attempt), refresh);
  return { view: portfolioView(memory, key, attempt), refresh };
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
