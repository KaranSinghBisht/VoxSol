'use client';

import { getAccessToken } from '@privy-io/react-auth';
import type { Address } from '@solana/kit';
import { useEffect, useReducer, type Dispatch } from 'react';
import { useSessionReports } from '@/features/auth/session-reports';
import type { Signer } from '@/features/signing/use-signer';
import {
  ADD_CONTACT_START,
  addContactAfter,
  type AddContactEvent,
  type AddContactState,
} from './add-contact-flow';
import { saveContact } from './contacts-api';
import type { AddContactRequest } from './contract';
import { checkNewContact } from './new-contact';
import { runAddContact } from './run-add-contact';

export interface AddContact {
  readonly state: AddContactState;
  readonly dispatch: Dispatch<AddContactEvent>;
  /** "Review": checks the name and the pasted address. */
  readonly review: () => void;
  /** "Save with your passkey": signs and saves. Call it straight from the tap. */
  readonly save: () => void;
}

interface AddContactOptions {
  readonly userId: string;
  readonly wallet: Address;
  readonly signer: Signer;
  /** Every name in the address book now, for the in-use check. */
  readonly namesInUse: readonly string[];
  /** Called once a contact is saved, to reload the list. */
  readonly onSaved: () => void;
}

/** The add-contact flow's state and its two actions. */
export function useAddContact(options: AddContactOptions): AddContact {
  const { userId, wallet, signer, namesInUse, onSaved } = options;
  const { report } = useSessionReports();
  const [state, dispatch] = useReducer(addContactAfter, ADD_CONTACT_START);

  const saved = state.phase === 'closed' ? state.saved : null;
  useEffect(() => {
    if (saved !== null) onSaved();
  }, [saved, onSaved]);

  const review = () => {
    if (state.phase !== 'editing') return;
    dispatch({ type: 'review', check: checkNewContact(state.draft, { wallet, namesInUse }) });
  };

  const save = () => {
    if (state.phase !== 'reviewing' || signer.status !== 'ready') return;
    dispatch({ type: 'start' });
    const post = async (request: AddContactRequest) => {
      const outcome = await saveContact(request, new AbortController().signal, {
        getToken: getAccessToken,
      });
      report(userId, outcome);
      return outcome;
    };
    // Signing opens the passkey prompt before anything here is awaited.
    void runAddContact(
      { sign: signer.signMessage, save: post, now: () => new Date(), dispatch },
      wallet,
      state.contact,
    );
  };

  return { state, dispatch, review, save };
}
