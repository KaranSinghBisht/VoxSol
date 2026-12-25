'use client';

import { useMfaEnrollment, usePrivy, type User } from '@privy-io/react-auth';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { DeleteAccountRow } from '@/features/account-deletion/delete-account-row';
import { PrivyGuide } from '@/features/auth/privy-guide';
import { Disclosure } from '@/ui/disclosure';
import { CARD, SECONDARY_BUTTON } from '@/ui/styles';
import { BackupSignInItem } from './backup-sign-in';
import { KeyExportItem } from './key-export-item';
import { SafetyItem } from './safety-item';
import { readSafetyStatus } from './safety-status';

/**
 * The account-safety checklist, shown once you're signed in: a passkey that
 * approves payments, an authenticator app as its backup, and a second sign-in
 * on another inbox. Privy can't recover a locked account, so these are the
 * only ways back in after a lost phone or a lost Google account.
 */
export function SafetyChecklist() {
  const { ready, authenticated, user } = usePrivy();
  if (!ready || !authenticated || !user) return null;
  return <Checklist user={user} />;
}

function Checklist({ user }: { readonly user: User }) {
  const t = useTranslations('Safety');
  const titleId = useId();
  const status = readSafetyStatus(user);
  const complete = status.done === status.total;
  // Folded away for someone who arrives with everything done, never while they are doing it.
  const [folded] = useState(complete);
  const items = (
    <ul className="flex flex-col gap-3">
      <MfaItem title={t('passkeyTitle')} why={t('passkeyWhy')} done={status.passkey} />
      <MfaItem
        title={t('authenticatorTitle')}
        why={t('authenticatorWhy')}
        done={status.authenticator}
      />
      <BackupSignInItem backup={status.backupSignIn} />
    </ul>
  );

  return (
    <section aria-labelledby={titleId} className={CARD}>
      <h2 id={titleId} className="wide text-2xl leading-snug">
        {t('title')}
      </h2>
      <p className="text-muted-foreground">{complete ? t('allDone') : t('intro')}</p>
      {/* Announced as rows complete, since a row's button only changes its label when it does. */}
      <p role="status" className="font-medium">
        {t('progress', { done: status.done, total: status.total })}
      </p>
      {folded ? <Disclosure label={t('manage')}>{items}</Disclosure> : items}
      <KeyExportItem user={user} />
      <DeleteAccountRow />
    </section>
  );
}

interface MfaItemProps {
  readonly title: string;
  readonly why: string;
  readonly done: boolean;
}

/**
 * A passkey or an authenticator app, both set up in Privy's own MFA modal:
 * "Set up" until the method exists, then "Manage", because the same modal
 * lists the methods and adds or removes them (a lost phone's passkey, say).
 * Privy's modal offers every method turned on for the app, creates a passkey
 * first if the user has none, and updates `user.mfaMethods` when it's done.
 * In Privy 3.52.1 its promise resolves only after a successful enrollment and
 * stays pending if the modal is closed; the catch is for any later version
 * that rejects instead.
 */
function MfaItem({ title, why, done }: MfaItemProps) {
  const t = useTranslations('Safety');
  const { showMfaEnrollmentModal } = useMfaEnrollment();
  const [failed, setFailed] = useState(false);
  const label = done ? t('manage') : t('setUp');

  const open = () => {
    setFailed(false);
    showMfaEnrollmentModal().catch(() => {
      setFailed(true);
    });
  };

  return (
    <SafetyItem title={title} why={why} done={done}>
      <PrivyGuide screen="mfa">
        {(describedBy) => (
          <button
            type="button"
            className={`${SECONDARY_BUTTON} self-start`}
            // Two rows have the same button: heard alone, each says which it is.
            aria-label={`${label}: ${title}`}
            aria-describedby={describedBy}
            onClick={open}
          >
            {label}
          </button>
        )}
      </PrivyGuide>
      {failed && <p role="alert">{t('actionFailed')}</p>}
    </SafetyItem>
  );
}
