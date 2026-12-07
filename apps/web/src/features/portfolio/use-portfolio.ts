'use client';

import { getAccessToken } from '@privy-io/react-auth';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '@/features/auth/api-call';
import { ok, unavailable, type ApiOutcome } from '@/features/auth/api-outcome';
import { useSessionReports } from '@/features/auth/session-reports';
import { useAutomaticRetry } from '@/features/auth/use-automatic-retry';
import type { CurrencyCode } from './currencies';
import { freshBalancesRead, holdingsQuery, wantsFreshBalances } from './fresh-balances';
import type { Holdings } from './holdings';
import { readAsOf, readHoldingsResponse } from './holdings-response';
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
  const key = requestKey(address, currency);
  const [question, setQuestion] = useState({ key, attempt: 0 });
  const [memory, setMemory] = useState<PortfolioMemory>(NO_ANSWERS);

  // A new address or currency is a new question with its own attempt number.
  // Otherwise, after switching away and back before the answer arrives, the
  // old answer for this key would pass for the answer to the new request.
  const attempt = question.key === key ? question.attempt : question.attempt + 1;
  if (question.key !== key) setQuestion({ key, attempt });

  useEffect(() => {
    const controller = new AbortController();
    const settle = ({ outcome, asOf }: FetchedHoldings) => {
      // An aborted request belongs to an address, currency or attempt that has moved on.
      if (controller.signal.aborted) return;
      // The time the balances were read, which is earlier than now when the
      // server reused them; never later than this device's own clock.
      const at = Math.min(asOf ?? Date.now(), Date.now());
      setMemory((current) => recordAnswer(current, { key, attempt, outcome, at }));
      report(userId, outcome);
    };
    fetchHoldings(address, currency, controller.signal).then(settle, () => {
      settle({ outcome: unavailable(), asOf: null });
    });
    return () => {
      controller.abort();
    };
  }, [userId, address, currency, key, attempt, report]);

  const refresh = useCallback(() => {
    setQuestion((current) => ({ ...current, attempt: current.attempt + 1 }));
  }, []);

  useAutomaticRetry(key, currentOutcome(memory, key, attempt), refresh);
  return { view: portfolioView(memory, key, attempt), refresh };
}

interface FetchedHoldings {
  readonly outcome: ApiOutcome<Holdings>;
  /** When the balances were read from the chain, if the server said. */
  readonly asOf: number | null;
}

/** The holdings from GET /api/portfolio, or why there are none to show. */
async function fetchHoldings(
  address: string,
  currency: CurrencyCode,
  signal: AbortSignal,
): Promise<FetchedHoldings> {
  const fresh = wantsFreshBalances(address);
  let asOf: number | null = null;
  const outcome = await callApi(
    {
      path: `/api/portfolio?${holdingsQuery(address, currency, fresh)}`,
      signal,
      read: (body) => {
        asOf = readAsOf(body);
        return holdingsOutcome(body, currency);
      },
    },
    { getToken: getAccessToken },
  );
  if (fresh && outcome.kind === 'ok') freshBalancesRead(address);
  return { outcome, asOf };
}

/** A body that isn't holdings in the currency asked for shows the error state, not a broken page. */
function holdingsOutcome(body: unknown, currency: CurrencyCode): ApiOutcome<Holdings> {
  const holdings = readHoldingsResponse(body, currency);
  return holdings === null ? unavailable() : ok(holdings);
}
