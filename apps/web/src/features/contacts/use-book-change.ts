'use client';

import { getAccessToken } from '@privy-io/react-auth';
import type { Address } from '@solana/kit';
import { useSessionReports } from '@/features/auth/session-reports';
import type { Signer } from '@/features/signing/use-signer';
import type { ChangeFailure } from './add-contact-flow';
import { runBookChange, type ChangeOutcome, type PreparedChange } from './book-change';
import type { SeenChange } from './book-memory';
import { submitChange } from './contacts-api';
import type { BookChangeRequest } from './contract';

/** The events a change reports to its flow, add or remove alike. */
export type ChangeEvent =
  | { readonly type: 'signed' }
  | { readonly type: 'failed'; readonly failure: ChangeFailure }
  | { readonly type: 'saved' };

export interface BookChangeOptions {
  readonly userId: string;
  /** From the Privy session in this browser. */
  readonly wallet: Address;
  readonly signer: Signer;
  readonly remember: (seen: SeenChange) => void;
  /** The book on screen may be an old one, so nothing is signed for it. */
  readonly reloading: boolean;
  /** Reloads the book: after a change is stored, or after another device changed it. */
  readonly reload: () => void;
}

function failureOf(outcome: ChangeOutcome): ChangeFailure | null {
  if (outcome.ok) return null;
  return outcome.step === 'sign'
    ? { step: 'sign', failure: outcome.failure }
    : { step: 'save', problem: outcome.problem };
}

/**
 * Signs and saves one prepared change, reporting to `dispatch`. Call the
 * returned function straight from the approving tap: the passkey prompt
 * opens before anything is awaited.
 */
export function useBookChange(options: BookChangeOptions) {
  const { userId, wallet, signer, remember, reload } = options;
  const { report } = useSessionReports();
  return (prepared: PreparedChange, dispatch: (event: ChangeEvent) => void) => {
    const save = async (request: BookChangeRequest) => {
      const outcome = await submitChange(request, new AbortController().signal, {
        getToken: getAccessToken,
      });
      // A refused session shows "Sign in again" in the session panel.
      report(userId, outcome);
      return outcome;
    };
    const deps = {
      sign: signer.signMessage,
      save,
      onSigned: () => {
        dispatch({ type: 'signed' });
      },
      remember,
      now: () => new Date(),
    };
    void runBookChange(deps, wallet, prepared).then((outcome) => {
      const failure = failureOf(outcome);
      dispatch(failure === null ? { type: 'saved' } : { type: 'failed', failure });
      // Stored, or changed on another device: either way the book to show is the server's newest.
      if (
        failure === null ||
        (failure.step === 'save' && failure.problem === 'changed_elsewhere')
      ) {
        reload();
      }
    });
  };
}
