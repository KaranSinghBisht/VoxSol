'use client';

import { getAccessToken } from '@privy-io/react-auth';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSessionReports } from '@/features/auth/session-reports';
import { fetchActivityPage } from './activity-api';
import { askingMore, firstPage, LOADING, nextPage, type ActivityList } from './activity-list';

const API = { getToken: getAccessToken };

export interface Activity {
  readonly list: ActivityList;
  /** Loads the list again from the newest entry. */
  readonly reload: () => void;
  /** Loads the next page, when there is one and none is on its way. */
  readonly more: () => void;
}

interface Shown {
  /** Whose list and which load it belongs to. */
  readonly owner: string;
  readonly list: ActivityList;
}

/**
 * The signed-in user's activity from VoxSol's server, a page at a time.
 * Asked for each time the section opens (so a send or swap made meanwhile
 * shows: the server reads the ledger afresh on every page), and again on
 * reload. A page that answers after the user, or the load, changed is
 * dropped. Every answer goes to the session reports, so a refused session
 * shows "Sign in again".
 */
export function useActivity(userId: string): Activity {
  const { report } = useSessionReports();
  const [attempt, setAttempt] = useState(0);
  const [shown, setShown] = useState<Shown | null>(null);
  const owner = `${userId} ${String(attempt)}`;
  const moreRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetchActivityPage(null, controller.signal, API).then((outcome) => {
      if (controller.signal.aborted) return;
      report(userId, outcome);
      setShown({ owner, list: firstPage(outcome) });
    });
    return () => {
      controller.abort();
      moreRequest.current?.abort();
    };
  }, [owner, userId, report]);

  const list = shown?.owner === owner ? shown.list : LOADING;
  const cursor = list.phase === 'ready' && list.more !== 'loading' ? list.cursor : null;

  const more = useCallback(() => {
    if (cursor === null) return;
    const controller = new AbortController();
    moreRequest.current?.abort();
    moreRequest.current = controller;
    setShown((current) =>
      current?.owner === owner ? { owner, list: askingMore(current.list) } : current,
    );
    void fetchActivityPage(cursor, controller.signal, API).then((outcome) => {
      if (controller.signal.aborted) return;
      report(userId, outcome);
      setShown((current) =>
        current?.owner === owner ? { owner, list: nextPage(current.list, outcome) } : current,
      );
    });
  }, [cursor, owner, userId, report]);

  const reload = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  return { list, reload, more };
}
