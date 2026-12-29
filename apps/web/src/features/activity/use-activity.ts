'use client';

import { getAccessToken } from '@privy-io/react-auth';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSessionReports } from '@/features/auth/session-reports';
import { fetchActivityPage, fetchFirstLook } from './activity-api';
import {
  askingMore,
  firstLook,
  firstPage,
  LOADING,
  nextPage,
  type ActivityList,
  type ActivityMemory,
} from './activity-list';

const API = { getToken: getAccessToken };

export interface Activity {
  readonly list: ActivityList;
  /** The whole list is on its way: this one is from before, or the first look. */
  readonly refreshing: boolean;
  /** The list is the first look: what VoxSol itself recorded, without what arrived. */
  readonly early: boolean;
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
  /** The first look, until the whole page is here. */
  readonly early?: true;
}

/** The list on screen, and the loads that fill it: one now, and one at each `reload`. */
function useLoads(userId: string, memory: ActivityMemory) {
  const { report } = useSessionReports();
  const [attempt, setAttempt] = useState(0);
  const [shown, setShown] = useState<Shown | null>(() => {
    const list = memory.userId === userId ? memory.last() : null;
    return list && { userId, owner: 'before', list };
  });
  const owner = `${userId} ${String(attempt)}`;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void fetchActivityPage(null, signal, API).then((outcome) => {
      if (signal.aborted) return;
      report(userId, outcome);
      setShown({ userId, owner, list: firstPage(outcome) });
    });
    if (memory.userId !== userId || memory.last() === null) {
      void fetchFirstLook(signal, API).then((outcome) => {
        const list = firstLook(outcome);
        if (signal.aborted || list === null) return;
        // Whatever the page answered wins, a failure included.
        setShown((now) => (now?.owner === owner ? now : { userId, owner, list, early: true }));
      });
    }
    return () => {
      controller.abort();
    };
  }, [memory, owner, userId, report]);

  useEffect(() => {
    if (shown !== null && shown.early !== true) memory.keep(shown.list);
  }, [memory, shown]);

  const reload = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);
  return { shown, setShown, owner, reload };
}

/**
 * The signed-in user's activity from VoxSol's server, a page at a time.
 * Asked for each time the section opens (so a send or swap made meanwhile
 * shows: the server reads the ledger afresh on every page), and again on
 * reload. Reading the chain takes seconds, so the list this person saw last
 * stays until the new one is here, marked as `refreshing`, and nothing is
 * added to it meanwhile. With no such list, a quick first look at VoxSol's
 * own entries is asked for beside the page. A page that answers after the
 * user, or the load, changed is dropped. Every page goes to the session
 * reports, so a refused session shows "Sign in again".
 */
export function useActivity(userId: string, memory: ActivityMemory): Activity {
  const { report } = useSessionReports();
  const { shown, setShown, owner, reload } = useLoads(userId, memory);
  const moreRequest = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      moreRequest.current?.abort();
    },
    [owner],
  );

  const current = shown?.owner === owner ? shown : null;
  const list = current?.list ?? listBefore(shown, userId);
  const early = current?.early === true;
  const refreshing = early || (current === null && list.phase === 'ready');
  const cursor =
    list.phase === 'ready' && !refreshing && list.more !== 'loading' ? list.cursor : null;

  const more = useCallback(() => {
    if (cursor === null) return;
    const controller = new AbortController();
    moreRequest.current?.abort();
    moreRequest.current = controller;
    const change = (to: (list: ActivityList) => ActivityList) => {
      setShown((now) => (now?.owner === owner ? { ...now, list: to(now.list) } : now));
    };
    change(askingMore);
    void fetchActivityPage(cursor, controller.signal, API).then((outcome) => {
      if (controller.signal.aborted) return;
      report(userId, outcome);
      change((before) => nextPage(before, outcome));
    });
  }, [cursor, owner, userId, report, setShown]);

  return { list, refreshing, early, reload, more };
}

/** The list from an earlier load, if it is this person's. A page then on its way was dropped. */
function listBefore(shown: Shown | null, userId: string): ActivityList {
  if (shown?.userId !== userId || shown.list.phase !== 'ready') return LOADING;
  return { ...shown.list, more: 'idle' };
}
