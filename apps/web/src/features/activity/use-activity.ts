'use client';

import { getAccessToken } from '@privy-io/react-auth';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSessionReports } from '@/features/auth/session-reports';
import { fetchActivityPage } from './activity-api';
import {
  askingMore,
  firstPage,
  LOADING,
  nextPage,
  type ActivityList,
  type ActivityMemory,
} from './activity-list';

const API = { getToken: getAccessToken };

export interface Activity {
  readonly list: ActivityList;
  /** The list is the one from before: a newer one is on its way. */
  readonly refreshing: boolean;
  /** Loads the list again from the newest entry. */
  readonly reload: () => void;
  /** Loads the next page, when there is one and none is on its way. */
  readonly more: () => void;
}

interface Shown {
  readonly userId: string;
  /** Whose list and which load it belongs to. */
  readonly owner: string;
  readonly list: ActivityList;
}

/**
 * The signed-in user's activity from VoxSol's server, a page at a time.
 * Asked for each time the section opens (so a send or swap made meanwhile
 * shows: the server reads the ledger afresh on every page), and again on
 * reload. Reading the chain takes seconds, so the list this person saw last
 * stays until the new one is here, marked as `refreshing`, and nothing is
 * added to it meanwhile. A page that answers after the user, or the load, changed is
 * dropped. Every answer goes to the session reports, so a refused session
 * shows "Sign in again".
 */
export function useActivity(userId: string, memory: ActivityMemory): Activity {
  const { report } = useSessionReports();
  const [attempt, setAttempt] = useState(0);
  const [shown, setShown] = useState<Shown | null>(() => {
    const list = memory.userId === userId ? memory.last() : null;
    return list && { userId, owner: 'before', list };
  });
  const owner = `${userId} ${String(attempt)}`;
  const moreRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetchActivityPage(null, controller.signal, API).then((outcome) => {
      if (controller.signal.aborted) return;
      report(userId, outcome);
      setShown({ userId, owner, list: firstPage(outcome) });
    });
    return () => {
      controller.abort();
      moreRequest.current?.abort();
    };
  }, [owner, userId, report]);

  useEffect(() => {
    if (shown !== null) memory.keep(shown.list);
  }, [memory, shown]);

  const list = shown?.owner === owner ? shown.list : listBefore(shown, userId);
  const refreshing = shown?.owner !== owner && list.phase === 'ready';
  const cursor =
    list.phase === 'ready' && !refreshing && list.more !== 'loading' ? list.cursor : null;

  const more = useCallback(() => {
    if (cursor === null) return;
    const controller = new AbortController();
    moreRequest.current?.abort();
    moreRequest.current = controller;
    setShown((current) =>
      current?.owner === owner ? { ...current, list: askingMore(current.list) } : current,
    );
    void fetchActivityPage(cursor, controller.signal, API).then((outcome) => {
      if (controller.signal.aborted) return;
      report(userId, outcome);
      setShown((current) =>
        current?.owner === owner ? { ...current, list: nextPage(current.list, outcome) } : current,
      );
    });
  }, [cursor, owner, userId, report]);

  const reload = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  return { list, refreshing, reload, more };
}

/** The list from an earlier load, if it is this person's. A page then on its way was dropped. */
function listBefore(shown: Shown | null, userId: string): ActivityList {
  if (shown?.userId !== userId || shown.list.phase !== 'ready') return LOADING;
  return { ...shown.list, more: 'idle' };
}
