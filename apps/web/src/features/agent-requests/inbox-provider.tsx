'use client';

import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { InboxContext, type InboxContextValue } from './inbox-context';
import type { Settlement } from './review-link';
import {
  EMPTY_SESSION,
  openAskOver,
  reduceSession,
  type Session,
  type SessionEvent,
} from './session';
import { useAgentRequests } from './use-agent-requests';

/** Holds the inbox and the open ask above the section switch, so leaving a screen does not drop them. */
export function AgentInboxProvider({
  userId,
  children,
}: {
  readonly userId: string | null;
  readonly children: ReactNode;
}) {
  const requests = useAgentRequests(userId);
  const { answered, refresh } = requests;
  const [session, setSession] = useState<Session>(EMPTY_SESSION);
  const sessionRef = useRef(session);
  const apply = useCallback((event: SessionEvent) => {
    const step = reduceSession(sessionRef.current, event);
    sessionRef.current = step.session;
    setSession(step.session);
    return step;
  }, []);
  const settle = useCallback(
    (settlement: Settlement, named: string | null) => {
      const requestId = named ?? sessionRef.current.link?.requestId ?? null;
      apply({ type: 'settle', settlement, requestId });
      if (settlement === 'linked' && requestId !== null) answered(requestId);
      refresh();
    },
    [answered, apply, refresh],
  );
  useEffect(() => {
    apply(userId === null ? { type: 'sign-out' } : { type: 'sign-in', userId });
  }, [apply, userId]);
  useEffect(() => {
    const over = openAskOver(sessionRef.current, requests.inbox, requests.now, userId);
    if (over !== null) apply({ type: 'settle', settlement: over });
  }, [apply, requests.inbox, requests.now, userId]);
  const value: InboxContextValue = {
    userId,
    inbox: requests.inbox,
    now: requests.now,
    session,
    latestSession: () => sessionRef.current,
    pauseWorking: requests.pauseWorking,
    pauseFailed: requests.pauseFailed,
    decline: requests.decline,
    refresh,
    apply,
    settle,
    turnPause: requests.turnPause,
  };
  return <InboxContext.Provider value={value}>{children}</InboxContext.Provider>;
}

export function useInbox(): InboxContextValue | null {
  return useContext(InboxContext);
}
