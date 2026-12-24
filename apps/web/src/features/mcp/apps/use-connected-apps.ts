'use client';

import { getAccessToken } from '@privy-io/react-auth';
import { useCallback, useEffect, useState } from 'react';
import { disconnectApp, fetchApps, type AppsResponse } from './apps-api';

const API = { getToken: getAccessToken };

export type AppsView =
  | { readonly state: 'loading' }
  | { readonly state: 'hidden' }
  | { readonly state: 'failed' }
  | { readonly state: 'ready'; readonly apps: AppsResponse };

export type DisconnectState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'working' | 'done' | 'failed'; readonly grantId: string };

export interface ConnectedApps {
  readonly view: AppsView;
  readonly disconnecting: DisconnectState;
  readonly disconnect: (grantId: string) => void;
  readonly reload: () => void;
}

/**
 * The signed-in user's connected apps. Disconnecting asks the server,
 * which ends the connection before it answers; the list then reloads, so
 * what shows is what the server holds. `onEnded` hears of it too: what the
 * app was waiting for ended with it.
 */
export function useConnectedApps(onEnded?: () => void): ConnectedApps {
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<AppsView>({ state: 'loading' });
  const [disconnecting, setDisconnecting] = useState<DisconnectState>({ phase: 'idle' });

  useEffect(() => {
    const controller = new AbortController();
    void fetchApps(controller.signal, API).then((outcome) => {
      if (controller.signal.aborted) return;
      if (outcome.kind !== 'ok') setView({ state: 'failed' });
      else if (outcome.value.kind === 'not_available') setView({ state: 'hidden' });
      else setView({ state: 'ready', apps: outcome.value.apps });
    });
    return () => {
      controller.abort();
    };
  }, [attempt]);

  const reload = useCallback(() => {
    setAttempt((current) => current + 1);
  }, []);

  const disconnect = useCallback(
    (grantId: string) => {
      setDisconnecting({ phase: 'working', grantId });
      void disconnectApp(grantId, new AbortController().signal, API).then((outcome) => {
        const done = outcome.kind === 'ok' && outcome.value;
        setDisconnecting({ phase: done ? 'done' : 'failed', grantId });
        if (!done) return;
        reload();
        onEnded?.();
      });
    },
    [onEnded, reload],
  );

  return { view, disconnecting, disconnect, reload };
}
