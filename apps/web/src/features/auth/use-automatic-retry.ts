'use client';

import { useEffect, useState } from 'react';
import { automaticRetryDelayMs, type ApiOutcome } from './api-outcome';

/**
 * Asks again by itself, at most once per key, when the latest answer was
 * unavailable and the server said when to come back. It waits the full
 * Retry-After; after that one try, only the user's "Try again" asks, so a
 * server in trouble isn't kept busy by the app.
 *
 * `key` names what is being asked for (a user, or an address and currency);
 * `latest` is the answer to the request now on screen, or null while a
 * request is still pending.
 */
export function useAutomaticRetry(
  key: string,
  latest: ApiOutcome<unknown> | null,
  retry: () => void,
): void {
  const [usedFor, setUsedFor] = useState<string | null>(null);
  const delay = latest !== null && usedFor !== key ? automaticRetryDelayMs(latest) : null;

  useEffect(() => {
    if (delay === null) return;
    const timer = setTimeout(() => {
      setUsedFor(key);
      retry();
    }, delay);
    return () => {
      clearTimeout(timer);
    };
  }, [key, delay, retry]);
}
