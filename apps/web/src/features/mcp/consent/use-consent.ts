'use client';

import { getAccessToken } from '@privy-io/react-auth';
import { useEffect, useReducer } from 'react';
import { openRequest, sendDecision } from './consent-api';
import { consentStep, grantedScopes, START, type ConsentState } from './consent-flow';
import type { FragmentRequest, RequestMemory } from './request-fragment';

const API = { getToken: getAccessToken };

export interface Consent {
  readonly state: ConsentState;
  readonly decide: (approve: boolean) => void;
  readonly setAsk: (alsoAsk: boolean) => void;
  readonly retry: () => void;
}

/** The phases after which the request in session storage is of no more use. */
const FINISHED: ReadonlySet<ConsentState['phase']> = new Set(['leaving', 'unknown', 'invalid']);

/**
 * Drives consent-flow.ts for one request with the signed-in user's Privy
 * token: opens it (the server checks it again and stores it as this
 * user's), sends the tap, and once the server has answered, forgets the
 * request and sends the browser back to the client.
 */
export function useConsent(request: FragmentRequest, memory: RequestMemory): Consent {
  const [state, dispatch] = useReducer(consentStep, START);

  useEffect(() => {
    if (state.phase !== 'loading') return;
    const controller = new AbortController();
    void openRequest(request, controller.signal, API).then((outcome) => {
      if (!controller.signal.aborted) dispatch({ type: 'opened', outcome });
    });
    return () => {
      controller.abort();
    };
  }, [state.phase, request]);

  const handle = state.phase === 'deciding' ? state.handle : null;
  const approve = state.phase === 'deciding' ? state.approve : null;
  const offered = state.phase === 'deciding' ? state.screen.offered : null;
  const alsoAsk = state.phase === 'deciding' ? state.alsoAsk : null;
  useEffect(() => {
    if (handle === null || approve === null || offered === null || alsoAsk === null) return;
    // Not aborted on unmount: once tapped, the decision stands.
    const scopes = approve ? grantedScopes(offered, alsoAsk) : [];
    void sendDecision(handle, approve, new AbortController().signal, API, scopes).then(
      (outcome) => {
        dispatch({ type: 'decided', outcome });
      },
    );
  }, [handle, approve, offered, alsoAsk]);

  const leaveTo = state.phase === 'leaving' ? state.url : null;
  const done = FINISHED.has(state.phase);
  useEffect(() => {
    if (done) memory.clear();
    if (leaveTo !== null) window.location.assign(leaveTo);
  }, [done, leaveTo, memory]);

  return {
    state,
    decide: (yes) => {
      dispatch({ type: 'decide', approve: yes });
    },
    setAsk: (alsoAsk) => {
      dispatch({ type: 'setAsk', alsoAsk });
    },
    retry: () => {
      dispatch({ type: 'retry' });
    },
  };
}
