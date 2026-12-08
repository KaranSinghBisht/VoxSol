'use client';

import { getAccessToken } from '@privy-io/react-auth';
import { useEffect, useReducer } from 'react';
import { fetchDetails, sendDecision } from './consent-api';
import { consentStep, START, type ConsentState } from './consent-flow';
import type { HandleMemory } from './request-handle';

const API = { getToken: getAccessToken };

export interface Consent {
  readonly state: ConsentState;
  readonly decide: (approve: boolean) => void;
  readonly retry: () => void;
}

/**
 * Drives consent-flow.ts for one request with the signed-in user's Privy
 * token: reads the request, sends the tap, and once the server has
 * answered, forgets the handle and sends the browser back to the client.
 */
export function useConsent(handle: string, memory: HandleMemory): Consent {
  const [state, dispatch] = useReducer(consentStep, START);

  useEffect(() => {
    if (state.phase !== 'loading') return;
    const controller = new AbortController();
    void fetchDetails(handle, controller.signal, API).then((outcome) => {
      if (!controller.signal.aborted) dispatch({ type: 'details', outcome });
    });
    return () => {
      controller.abort();
    };
  }, [state.phase, handle]);

  const approve = state.phase === 'deciding' ? state.approve : null;
  useEffect(() => {
    if (approve === null) return;
    // Not aborted on unmount: once tapped, the decision stands.
    void sendDecision(handle, approve, new AbortController().signal, API).then((outcome) => {
      dispatch({ type: 'decided', outcome });
    });
  }, [approve, handle]);

  const leaveTo = state.phase === 'leaving' ? state.url : null;
  const done = state.phase === 'leaving' || state.phase === 'unknown';
  useEffect(() => {
    if (done) memory.clear();
    if (leaveTo !== null) window.location.assign(leaveTo);
  }, [done, leaveTo, memory]);

  return {
    state,
    decide: (yes) => {
      dispatch({ type: 'decide', approve: yes });
    },
    retry: () => {
      dispatch({ type: 'retry' });
    },
  };
}
