'use client';

import { getAccessToken } from '@privy-io/react-auth';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from './api-call';
import { unavailable, type ApiOutcome } from './api-outcome';
import { readMeResponse } from './me-response';
import { useAutomaticRetry } from './use-automatic-retry';

/**
 * - checking: no answer yet for this user
 * - verified: the server accepts the session
 * - signed-out: the server refused it, or it names someone else
 * - unavailable: no usable answer; 'retrying' while it is asked again
 */
export type ServerSessionState =
  'checking' | 'verified' | 'signed-out' | 'unavailable' | 'retrying';

export interface ServerSession {
  readonly state: ServerSessionState;
  /** Asks again, after an unavailable answer. */
  readonly retry: () => void;
}

interface CheckResult {
  readonly userId: string;
  readonly attempt: number;
  readonly outcome: ApiOutcome<string>;
}

/**
 * Asks VoxSol's server whether it accepts the signed-in user's Privy session:
 * once per user, and again on each retry. A result counts only for the user
 * and attempt it was asked for, so a slow answer can't land on the wrong one.
 * The next slice turns this call into the profile load.
 */
export function useServerSession(userId: string | undefined): ServerSession {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<CheckResult | null>(null);

  useEffect(() => {
    if (userId === undefined) return;
    const controller = new AbortController();
    const settle = (outcome: ApiOutcome<string>) => {
      // A cancelled check belongs to a user who has since changed or left.
      if (!controller.signal.aborted) setResult({ userId, attempt, outcome });
    };
    checkSession(userId, controller.signal).then(settle, () => {
      settle(unavailable());
    });
    return () => {
      controller.abort();
    };
  }, [userId, attempt]);

  const retry = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  const current = userId !== undefined && result?.userId === userId ? result : null;
  useAutomaticRetry(userId ?? '', current?.attempt === attempt ? current.outcome : null, retry);
  return { state: stateOf(current, attempt), retry };
}

function stateOf(current: CheckResult | null, attempt: number): ServerSessionState {
  if (current === null) return 'checking';
  // An answer for an earlier attempt means a retry is under way.
  if (current.attempt !== attempt) return 'retrying';
  switch (current.outcome.kind) {
    case 'ok':
      return 'verified';
    case 'signed-out':
      return 'signed-out';
    case 'unavailable':
      return 'unavailable';
  }
}

/** Whether /api/me accepts the access token and names the same user. */
function checkSession(userId: string, signal: AbortSignal): Promise<ApiOutcome<string>> {
  return callApi(
    { path: '/api/me', signal, read: (body) => readMeResponse(body, userId) },
    { getToken: getAccessToken },
  );
}
