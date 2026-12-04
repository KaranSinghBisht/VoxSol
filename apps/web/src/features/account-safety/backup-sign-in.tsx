'use client';

import { useLinkAccount, useModalStatus } from '@privy-io/react-auth';
import { useUpdateEmail } from '@privy-io/react-auth/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useReducer, useRef, type Dispatch, type RefObject } from 'react';
import { PrivyGuide } from '@/features/auth/privy-guide';
import { SUPPORT_EMAIL, supportLink } from '@/features/auth/support-email';
import { SECONDARY_BUTTON } from '@/ui/styles';
import {
  BACKUP_LINK_IDLE,
  backupLinkReducer,
  privyErrorCodeOf,
  type BackupFlow,
  type BackupLinkEvent,
  type BackupProblem,
} from './backup-link-flow';
import { SafetyItem } from './safety-item';
import type { BackupSignIn } from './safety-status';

interface BackupActions {
  readonly alert: BackupProblem | null;
  readonly addEmail: () => void;
  readonly addGoogle: () => void;
  /**
   * Opens Privy's change-email screen. Privy swaps the address in one step
   * once the new inbox is verified, so the old one stays linked until then,
   * and Privy shows its own errors there. Nothing here ever unlinks a
   * sign-in method.
   */
  readonly changeEmail: () => void;
}

/**
 * A second sign-in on another inbox: a backup email for Google users, or a
 * Google account for email users.
 */
export function BackupSignInItem({ backup }: { readonly backup: BackupSignIn }) {
  const t = useTranslations('Safety');
  const actions = useBackupActions();

  return (
    <SafetyItem title={t('backupTitle')} why={t('backupWhy')} done={backup.state === 'done'}>
      <BackupAction backup={backup} actions={actions} />
      {actions.alert && (
        <p role="alert">{actions.alert === 'taken' ? t('emailTaken') : t('actionFailed')}</p>
      )}
    </SafetyItem>
  );
}

function useBackupActions(): BackupActions {
  const [state, dispatch] = useReducer(backupLinkReducer, BACKUP_LINK_IDLE);
  const modalOpen = useModalCloseEvents(dispatch);
  const { update: openChangeEmail } = useUpdateEmail();
  const { linkEmail, linkGoogle } = useLinkAccount({
    onSuccess: ({ linkMethod }) => {
      dispatch({ type: 'success', method: linkMethod });
    },
    onError: (error, { linkMethod }) => {
      dispatch({ type: 'error', code: error, method: linkMethod });
    },
  });

  // Privy types these as returning nothing, but linkGoogle is async at
  // runtime; starting from a resolved promise catches a throw or a rejection.
  const start = (flow: BackupFlow, open: () => void) => {
    dispatch({ type: 'start', flow });
    Promise.resolve()
      .then(open)
      .catch((error: unknown) => {
        dispatch({ type: 'error', code: privyErrorCodeOf(error), method: flow });
        // A screen that failed to open never closes, so end the flow here.
        if (!modalOpen.current) dispatch({ type: 'modal-closed' });
      });
  };

  return {
    alert: state.alert,
    addEmail: () => {
      start('email', linkEmail);
    },
    addGoogle: () => {
      start('google', linkGoogle);
    },
    changeEmail: () => {
      start('email', openChangeEmail);
    },
  };
}

/**
 * Sends 'modal-closed' each time Privy's modal goes from open to closed, and
 * returns whether it is open now, for code outside render.
 */
function useModalCloseEvents(dispatch: Dispatch<BackupLinkEvent>): RefObject<boolean> {
  const { isOpen } = useModalStatus();
  const open = useRef(isOpen);
  useEffect(() => {
    const wasOpen = open.current;
    open.current = isOpen;
    if (wasOpen && !isOpen) dispatch({ type: 'modal-closed' });
  }, [isOpen, dispatch]);
  return open;
}

function BackupAction({
  backup,
  actions,
}: {
  readonly backup: BackupSignIn;
  readonly actions: BackupActions;
}) {
  const t = useTranslations('Safety');
  switch (backup.state) {
    case 'done':
      // Google can't be swapped in place, and unlinking it first would leave
      // no backup until a new one is verified, so support handles that.
      return backup.method === 'email' ? (
        <EmailAction label={t('changeBackupEmail')} onClick={actions.changeEmail} />
      ) : (
        <p className="text-sm">
          {t.rich('googleBackupNote', { email: SUPPORT_EMAIL, link: supportLink })}
        </p>
      );
    case 'add-email':
      return <EmailAction label={t('addEmail')} onClick={actions.addEmail} />;
    case 'add-google':
      return <Action label={t('addGoogle')} onClick={actions.addGoogle} />;
    case 'same-address':
      return (
        <>
          <p className="text-sm">{t('sameAddress')}</p>
          <EmailAction label={t('changeEmail')} onClick={actions.changeEmail} />
        </>
      );
  }
}

interface ActionProps {
  readonly label: string;
  readonly onClick: () => void;
  readonly describedBy?: string;
}

/** A button that opens Privy's email screen, with the Hindi guide to it. */
function EmailAction({ label, onClick }: ActionProps) {
  return (
    <PrivyGuide screen="email">
      {(describedBy) => <Action label={label} onClick={onClick} describedBy={describedBy} />}
    </PrivyGuide>
  );
}

function Action({ label, onClick, describedBy }: ActionProps) {
  return (
    <button
      type="button"
      className={`${SECONDARY_BUTTON} self-start`}
      aria-describedby={describedBy}
      onClick={onClick}
    >
      {label}
    </button>
  );
}
