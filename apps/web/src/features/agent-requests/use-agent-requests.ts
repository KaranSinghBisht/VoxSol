'use client';

import { getAccessToken } from '@privy-io/react-auth';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { ApiOutcome } from '@/features/auth/api-outcome';
import { declineRequest, fetchInbox, postPause, REFUSED } from './inbox-api';
import { EMPTY_INBOX, reduceInbox, type InboxState } from './inbox-rows';
import type { InboxBody } from './inbox-schema';
import { pollDelayMs, POLL_SIGNED_OUT, reducePoll, type PollState } from './poll';

const API = { getToken: getAccessToken };

export interface AgentRequests {
  readonly inbox: InboxState;
  readonly now: number;
  readonly decline: (id: string) => void;
  /** This ask was answered from this page: it is not listed any more. */
  readonly answered: (id: string) => void;
  /** Reads what is waiting again now, instead of at the next look. */
  readonly refresh: () => void;
  readonly turnPause: (action: 'pause' | 'resume') => void;
  readonly pauseWorking: boolean;
  readonly pauseFailed: boolean;
}

interface Loop {
  userId: string;
  pollRef: RefObject<PollState>;
  inboxRef: RefObject<InboxState>;
  publish: (next: InboxState) => void;
  timer: number | null;
  controller: AbortController | null;
  stopped: boolean;
}

/** The monotonic clock the countdown and the poll share. Never Date.now(). */
function clock(): number {
  return performance.now();
}

/** Reads the inbox while this user is signed in, and drops it when they leave. */
export function useAgentRequests(userId: string | null): AgentRequests {
  const [inbox, setInbox] = useState<InboxState>(EMPTY_INBOX);
  const [now, setNow] = useState(clock);
  const [pauseWorking, setPauseWorking] = useState(false);
  const [pauseFailed, setPauseFailed] = useState(false);
  const pollRef = useRef<PollState>(POLL_SIGNED_OUT);
  const inboxRef = useRef<InboxState>(EMPTY_INBOX);
  const armRef = useRef<() => void>(() => {});
  const publish = useCallback((next: InboxState) => {
    inboxRef.current = next;
    setInbox(next);
    setNow(clock());
  }, []);

  // The countdowns tick only while there is one to show: every component
  // that reads the inbox renders again with each tick.
  const ticking = inbox.rows.length > 0;
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => {
      setNow(clock());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [ticking]);

  useEffect(() => runLoop(userId, pollRef, inboxRef, publish, armRef), [publish, userId]);

  const refresh = useCallback(() => {
    pollRef.current = reducePoll(pollRef.current, { type: 'again' });
    armRef.current();
  }, []);

  const answered = useCallback(
    (id: string) => {
      publish(reduceInbox(inboxRef.current, { type: 'answered', id }));
    },
    [publish],
  );

  const decline = useCallback(
    (id: string) => {
      declineId(id, pollRef, inboxRef, publish);
    },
    [publish],
  );

  const turnPause = useCallback(
    (action: 'pause' | 'resume') => {
      savePause(action, setPauseWorking, setPauseFailed, refresh);
    },
    [refresh],
  );

  return { inbox, now, decline, answered, refresh, turnPause, pauseWorking, pauseFailed };
}

function runLoop(
  userId: string | null,
  pollRef: RefObject<PollState>,
  inboxRef: RefObject<InboxState>,
  publish: (next: InboxState) => void,
  armRef: RefObject<() => void>,
): () => void {
  if (userId === null) {
    pollRef.current = reducePoll(pollRef.current, { type: 'sign-out' });
    publish(reduceInbox(inboxRef.current, { type: 'sign-out' }));
    return () => {};
  }
  const loop = beginLoop(userId, pollRef, inboxRef, publish);
  const onVisibility = () => {
    onShown(loop);
  };
  document.addEventListener('visibilitychange', onVisibility);
  armRef.current = () => {
    armLoop(loop);
  };
  armLoop(loop);
  return () => {
    stopLoop(loop, armRef);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

function beginLoop(
  userId: string,
  pollRef: RefObject<PollState>,
  inboxRef: RefObject<InboxState>,
  publish: (next: InboxState) => void,
): Loop {
  const visible = document.visibilityState === 'visible';
  pollRef.current = reducePoll(pollRef.current, { type: 'sign-in', userId, now: clock(), visible });
  publish(reduceInbox(inboxRef.current, { type: 'sign-in', userId }));
  return { userId, pollRef, inboxRef, publish, timer: null, controller: null, stopped: false };
}

function armLoop(loop: Loop): void {
  if (loop.timer !== null) window.clearTimeout(loop.timer);
  loop.timer = null;
  if (loop.stopped) return;
  const delay = pollDelayMs(loop.pollRef.current, clock());
  if (delay === null) return;
  loop.timer = window.setTimeout(() => {
    void readOnce(loop);
  }, delay);
}

/** One GET. An aborted read is ignored, so a remount does not apply a stale answer. */
async function readOnce(loop: Loop): Promise<void> {
  loop.timer = null;
  const owner = loop.userId;
  loop.pollRef.current = reducePoll(loop.pollRef.current, { type: 'start' });
  loop.controller = new AbortController();
  const outcome = await fetchInbox(loop.controller.signal, API);
  if (loop.stopped || loop.controller.signal.aborted || loop.pollRef.current.userId !== owner)
    return;
  applyRead(loop, outcome);
  armLoop(loop);
}

function applyRead(loop: Loop, outcome: ApiOutcome<InboxBody | typeof REFUSED>): void {
  const now = clock();
  if (outcome.kind === 'unavailable') {
    const seconds = outcome.retryAfterSeconds;
    loop.pollRef.current = reducePoll(loop.pollRef.current, {
      type: 'fail',
      now,
      retryAfterMs: seconds === null ? null : seconds * 1000,
    });
    return;
  }
  const body = outcome.kind === 'ok' ? outcome.value : REFUSED;
  if (body === REFUSED) {
    // Signed out or refused: nothing the server said before stands, and asking
    // again won't change it. Read once more when the page is next shown.
    loop.pollRef.current = reducePoll(loop.pollRef.current, { type: 'halt', now });
    loop.publish(reduceInbox(EMPTY_INBOX, { type: 'sign-in', userId: loop.userId }));
    return;
  }
  loop.pollRef.current = reducePoll(loop.pollRef.current, { type: 'ok', now, canAsk: body.canAsk });
  loop.publish(reduceInbox(loop.inboxRef.current, { type: 'answer', body, now }));
}

/** Becoming visible marks every row stale before the fresh read, so none is shown as live. */
function onShown(loop: Loop): void {
  const shown = document.visibilityState === 'visible';
  loop.pollRef.current = reducePoll(
    loop.pollRef.current,
    shown ? { type: 'show', now: clock() } : { type: 'hide' },
  );
  if (shown) loop.publish(reduceInbox(loop.inboxRef.current, { type: 'stale' }));
  armLoop(loop);
}

function stopLoop(loop: Loop, armRef: RefObject<() => void>): void {
  loop.stopped = true;
  if (loop.timer !== null) window.clearTimeout(loop.timer);
  loop.controller?.abort();
  loop.pollRef.current = reducePoll(loop.pollRef.current, { type: 'stop' });
  armRef.current = () => {};
}

function declineId(
  id: string,
  pollRef: RefObject<PollState>,
  inboxRef: RefObject<InboxState>,
  publish: (next: InboxState) => void,
): void {
  const owner = pollRef.current.userId;
  publish(reduceInbox(inboxRef.current, { type: 'decline-start', id }));
  void declineRequest(id, new AbortController().signal, API).then((result) => {
    if (pollRef.current.userId !== owner) return;
    publish(reduceInbox(inboxRef.current, { type: 'decline-end', id, result }));
  });
}

function savePause(
  action: 'pause' | 'resume',
  setWorking: (value: boolean) => void,
  setFailed: (value: boolean) => void,
  refresh: () => void,
): void {
  setWorking(true);
  setFailed(false);
  void postPause(action, new AbortController().signal, API).then((saved) => {
    setWorking(false);
    if (!saved) setFailed(true);
    else refresh();
  });
}
