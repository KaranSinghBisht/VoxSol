'use client';

import { getAccessToken } from '@privy-io/react-auth';
import { useCallback, useEffect, useState } from 'react';

/** 'retrying' is a check asked for again after a failure, while its answer is pending. */
export type ServerSessionState = 'checking' | 'verified' | 'failed' | 'retrying';

export interface ServerSession {
  readonly state: ServerSessionState;
  /** Asks again, after a failed check. */
  readonly retry: () => void;
}

interface CheckResult {
  readonly userId: string;
  readonly attempt: number;
  readonly verified: boolean;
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
    const settle = (verified: boolean) => {
      // A cancelled check belongs to a user who has since changed or left.
      if (!controller.signal.aborted) setResult({ userId, attempt, verified });
    };
    checkSession(userId, controller.signal).then(settle, () => {
      settle(false);
    });
    return () => {
      controller.abort();
    };
  }, [userId, attempt]);

  const retry = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  if (userId === undefined || result?.userId !== userId) return { state: 'checking', retry };
  // An answer for an earlier attempt means a retry is under way.
  if (result.attempt !== attempt) return { state: 'retrying', retry };
  return { state: result.verified ? 'verified' : 'failed', retry };
}

/** True if /api/me accepts the access token and names the same user. */
async function checkSession(userId: string, signal: AbortSignal): Promise<boolean> {
  // Privy's module-level getAccessToken is stable across renders and
  // refreshes the token when it is about to expire.
  const token = await getAccessToken();
  if (token === null) return false;

  const response = await fetch('/api/me', {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
    signal,
  });
  if (!response.ok) return false;

  const body: unknown = await response.json();
  return typeof body === 'object' && body !== null && 'userId' in body && body.userId === userId;
}
