'use client';

import type { Address } from '@solana/kit';
import { useTranslations } from 'next-intl';
import type { Signer } from '@/features/signing/use-signer';
import { SECONDARY_BUTTON } from '@/ui/styles';
import { AddContactForm } from './add-contact-form';
import { AddContactReview } from './add-contact-review';
import { useAddContact } from './use-add-contact';

interface AddContactPanelProps {
  readonly userId: string;
  readonly wallet: Address;
  readonly signer: Signer;
  readonly namesInUse: readonly string[];
  readonly onSaved: () => void;
}

/**
 * "Add a contact": a name and a pasted address, a review of the address in
 * full and in the short form previews use, then the passkey signs the
 * contact record and the server stores it.
 */
export function AddContactPanel(props: AddContactPanelProps) {
  const t = useTranslations('Contacts');
  const { state, dispatch, review, save } = useAddContact(props);
  switch (state.phase) {
    case 'closed':
      return (
        <>
          {state.saved !== null && <p role="status">{t('saved', { name: state.saved })}</p>}
          <button
            type="button"
            className={`${SECONDARY_BUTTON} self-start`}
            onClick={() => {
              dispatch({ type: 'open' });
            }}
          >
            {t('add')}
          </button>
        </>
      );
    case 'editing':
      return <AddContactForm state={state} dispatch={dispatch} onReview={review} />;
    case 'reviewing':
    case 'signing':
    case 'saving':
      return (
        <AddContactReview
          state={state}
          signerStatus={props.signer.status}
          dispatch={dispatch}
          onSave={save}
        />
      );
  }
}
