'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { ApiOutcome } from './api-outcome';
import { refusedUserAfter } from './session-state';

export interface SessionReports {
  /** The user whose session VoxSol's server refused during this sign-in, or null. */
  readonly refusedUserId: string | null;
  /** Passes on an API answer about `userId`'s session. Only a refusal changes anything. */
  readonly report: (userId: string, outcome: ApiOutcome<unknown>) => void;
}

const SessionReportsContext = createContext<SessionReports | null>(null);

interface SessionReportsProviderProps {
  /** The signed-in user's Privy ID, or undefined while nobody is signed in. */
  readonly userId: string | undefined;
  readonly children: ReactNode;
}

/**
 * One record, for the whole signed-in page, of whether VoxSol's server has
 * refused the session. Every API call reports its answer here (the session
 * panel's /api/me check, the portfolio's loads and refreshes) and the
 * session panel reads it, so a refusal from any of them shows "Your session
 * ended" and "Sign in again" once, in the panel.
 */
export function SessionReportsProvider({ userId, children }: SessionReportsProviderProps) {
  const [refusedUserId, setRefusedUserId] = useState<string | null>(null);
  // A refusal belongs to one sign-in: when the user changes, sign-out
  // included, it is forgotten, so signing in again (even as the same user)
  // starts clean. Adjusting state while rendering is React's pattern for
  // resetting it when a prop changes.
  const [seenUserId, setSeenUserId] = useState(userId);
  if (seenUserId !== userId) {
    setSeenUserId(userId);
    setRefusedUserId(null);
  }

  const report = useCallback((answeredFor: string, outcome: ApiOutcome<unknown>) => {
    setRefusedUserId((current) => refusedUserAfter(current, answeredFor, outcome));
  }, []);
  const reports = useMemo(() => ({ refusedUserId, report }), [refusedUserId, report]);
  return <SessionReportsContext value={reports}>{children}</SessionReportsContext>;
}

/** The session reports of the SessionReportsProvider above. */
export function useSessionReports(): SessionReports {
  const reports = useContext(SessionReportsContext);
  if (reports === null) {
    throw new Error('useSessionReports needs a SessionReportsProvider above it.');
  }
  return reports;
}
