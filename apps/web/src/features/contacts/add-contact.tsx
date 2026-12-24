'use client';

import { useTranslations } from 'next-intl';
import { SECONDARY_BUTTON } from '@/ui/styles';
import { Ticked } from '@/ui/ticked';
import { AddContactForm } from './add-contact-form';
import { AddContactReview } from './add-contact-review';
import { useAddContact, type UsableBook } from './use-add-contact';
import type { BookChangeOptions } from './use-book-change';

interface AddContactPanelProps {
  readonly book: UsableBook;
  readonly change: BookChangeOptions;
}

/**
 * "Add a contact": a name and a pasted address, a review of the address in
 * full and in the short form previews use, then the passkey signs the
 * change to the book and the server stores it.
 */
export function AddContactPanel({ book, change }: AddContactPanelProps) {
  const t = useTranslations('Contacts');
  const { state, dispatch, review, save } = useAddContact({ ...change, book });
  switch (state.phase) {
    case 'closed':
      return (
        <>
          {state.saved !== null && (
            <p role="status">
              <Ticked>{t('saved', { name: state.saved })}</Ticked>
            </p>
          )}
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
          signerStatus={change.signer.status}
          dispatch={dispatch}
          onSave={save}
        />
      );
  }
}
