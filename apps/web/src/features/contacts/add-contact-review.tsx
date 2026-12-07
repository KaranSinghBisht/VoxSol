'use client';

import { shortAddress } from '@voxsol/spoken-preview';
import { useTranslations } from 'next-intl';
import type { Dispatch } from 'react';
import { PrivyGuide } from '@/features/auth/privy-guide';
import type { Signer } from '@/features/signing/use-signer';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import type { AddContactEvent, AddContactState } from './add-contact-flow';
import { ChangeStatus } from './change-status';

type Reviewing = Extract<AddContactState, { phase: 'reviewing' | 'signing' | 'saving' }>;

interface AddContactReviewProps {
  readonly state: Reviewing;
  readonly signerStatus: Signer['status'];
  readonly dispatch: Dispatch<AddContactEvent>;
  readonly onSave: () => void;
}

/**
 * The contact before it is signed: its name, its address in full to compare
 * with the source character by character, and the short form the payment
 * previews will show. "Save with your passkey" signs and stores it.
 */
export function AddContactReview({ state, signerStatus, dispatch, onSave }: AddContactReviewProps) {
  const t = useTranslations('Contacts');
  const { contact } = state;
  const short = shortAddress(contact.address);
  const busy = state.phase !== 'reviewing';
  const prepared = state.phase === 'reviewing' && state.prepared !== null;
  return (
    <div className="flex flex-col gap-3">
      <h3 className="font-semibold">{t('reviewTitle')}</h3>
      <p>{t('reviewIntro', { short })}</p>
      <dl className="flex flex-col gap-1">
        <dt className="text-sm text-muted-foreground">{t('reviewName')}</dt>
        <dd className="font-semibold">{contact.name}</dd>
        <dt className="text-sm text-muted-foreground">{t('reviewAddress')}</dt>
        <dd className="font-mono break-all select-all">{contact.address}</dd>
        <dt className="text-sm text-muted-foreground">{t('reviewShort')}</dt>
        <dd className="font-mono">{short}</dd>
      </dl>
      <PrivyGuide screen="approve">
        {(describedBy) => (
          <button
            type="button"
            className={`${PRIMARY_BUTTON} self-start aria-disabled:opacity-60`}
            aria-disabled={busy || !prepared || signerStatus !== 'ready'}
            aria-describedby={describedBy}
            onClick={onSave}
          >
            {t('save')}
          </button>
        )}
      </PrivyGuide>
      <button
        type="button"
        className={`${SECONDARY_BUTTON} self-start aria-disabled:opacity-60`}
        aria-disabled={busy}
        onClick={() => {
          dispatch({ type: 'back' });
        }}
      >
        {t('back')}
      </button>
      <ChangeStatus
        phase={state.phase}
        problem={state.phase === 'reviewing' ? state.problem : null}
        prepared={prepared}
        signerStatus={signerStatus}
      />
    </div>
  );
}
