'use client';

import { getAccessToken } from '@privy-io/react-auth';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from './api-call';
import { unavailable, type ApiOutcome } from './api-outcome';
import { readMeResponse } from './me-response';
import { useSessionReports } from './session-reports';
import { sessionState, type CheckResult, type ServerSessionState } from './session-state';
import { useAutomaticRetry } from './use-automatic-retry';

export interface ServerSession {
  readonly state: ServerSessionState;
  /** Asks again, after an unavailable answer. */
  readonly retry: () => void;
}

/**
 * Asks VoxSol's server whether it accepts the signed-in user's Privy session:
 * once per user, and again on each retry. A result counts only for the user
 * and attempt it was asked for, so a slow answer can't land on the wrong one.
 * The answer goes to the session reports too, and a refusal any other call
 * reported there (such as a portfolio refresh) ends the session here as
 * well. The next slice turns this call into the profile load.
 */
export function useServerSession(userId: string | undefined): ServerSession {
  const { refusedUserId, report } = useSessionReports();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<CheckResult | null>(null);

  useEffect(() => {
    if (userId === undefined) return;
    const controller = new AbortController();
    const settle = (outcome: ApiOutcome<string>) => {
      // A cancelled check belongs to a user who has since changed or left.
      if (controller.signal.aborted) return;
      setResult({ userId, attempt, outcome });
      report(userId, outcome);
    };
    checkSession(userId, controller.signal).then(settle, () => {
      settle(unavailable());
    });
    return () => {
      controller.abort();
    };
  }, [userId, attempt, report]);

  const retry = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  const state =
    userId === undefined ? 'checking' : sessionState(result, attempt, refusedUserId, userId);
  const current = userId !== undefined && result?.userId === userId ? result : null;
  // Once the session is refused, nothing is worth asking again.
  const latest = state !== 'signed-out' && current?.attempt === attempt ? current.outcome : null;
  useAutomaticRetry(userId ?? '', latest, retry);
  return { state, retry };
}

/** Whether /api/me accepts the access token and names the same user. */
function checkSession(userId: string, signal: AbortSignal): Promise<ApiOutcome<string>> {
  return callApi(
    { path: '/api/me', signal, read: (body) => readMeResponse(body, userId) },
    { getToken: getAccessToken },
  );
}
