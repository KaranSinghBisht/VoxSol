'use client';

import { getAccessToken, getIdentityToken, usePrivy } from '@privy-io/react-auth';
import { useEffect, useReducer, type Dispatch } from 'react';
import { useSessionReports } from '@/features/auth/session-reports';
import { useSigner, type Signer } from '@/features/signing/use-signer';
import type { OnboardingRequest } from './contract';
import {
  allTicked,
  FIRST_USE_START,
  firstUseAfter,
  type FirstUseEvent,
  type FirstUseState,
} from './first-use-flow';
import { saveFirstUse } from './onboarding-api';
import { runFirstUse } from './run-first-use';

export interface FirstUse {
  readonly state: FirstUseState;
  readonly dispatch: Dispatch<FirstUseEvent>;
  readonly signerStatus: Signer['status'];
  /** True when all three are ticked and the wallet can sign. */
  readonly canConfirm: boolean;
  /** "Confirm with your passkey": signs and saves. Call it straight from the tap. */
  readonly confirm: () => void;
}

/** The first-use screen's state, and its confirm action. `onDone` once the statement is stored. */
export function useFirstUse(onDone: () => void): FirstUse {
  const { user } = usePrivy();
  const { report } = useSessionReports();
  const signer = useSigner();
  const [state, dispatch] = useReducer(firstUseAfter, FIRST_USE_START);

  useEffect(() => {
    if (state.phase === 'done') onDone();
  }, [state.phase, onDone]);

  const wallet = signer.wallet;
  const canConfirm =
    state.phase === 'ticking' && allTicked(state.ticks) && signer.status === 'ready';
  const confirm = () => {
    if (!canConfirm || wallet === null || user === null) return;
    const userId = user.id;
    dispatch({ type: 'start' });
    const save = async (request: OnboardingRequest) => {
      const deps = { getToken: getAccessToken };
      const outcome = await saveFirstUse(request, new AbortController().signal, deps);
      // A refused session shows "Sign in again" in the session panel.
      report(userId, outcome);
      return outcome;
    };
    // Signing opens the passkey prompt before anything here is awaited.
    void runFirstUse(
      {
        sign: signer.signMessage,
        save,
        identityToken: getIdentityToken,
        now: () => new Date(),
        dispatch,
      },
      { wallet, userId },
    );
  };
  return { state, dispatch, signerStatus: signer.status, canConfirm, confirm };
}
