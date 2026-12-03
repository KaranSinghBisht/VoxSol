'use client';

import { useLinkAccount } from '@privy-io/react-auth';
import { useUpdateEmail } from '@privy-io/react-auth/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { SECONDARY_BUTTON } from '@/ui/styles';
import {
  backupLinkProblem,
  privyErrorCodeOf,
  type BackupFlow,
  type BackupProblem,
} from './backup-link-problem';
import { SafetyItem } from './safety-item';
import type { BackupSignIn } from './safety-status';

interface BackupActions {
  readonly problem: BackupProblem | null;
  readonly addEmail: () => void;
  readonly addGoogle: () => void;
  /**
   * Opens Privy's change-email screen. Privy swaps the address in one step
   * once the new inbox is verified, so the old one stays linked until then,
   * and Privy shows its own errors there.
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
      {actions.problem && (
        <p role="alert">{actions.problem === 'taken' ? t('emailTaken') : t('actionFailed')}</p>
      )}
    </SafetyItem>
  );
}

function useBackupActions(): BackupActions {
  const [problem, setProblem] = useState<BackupProblem | null>(null);
  // The flow this row started, so it ignores link errors from other screens.
  const activeFlow = useRef<BackupFlow | null>(null);
  const { update: openChangeEmail } = useUpdateEmail();

  const settle = (code: string | null, linkMethod: string) => {
    const flow = activeFlow.current;
    if (flow === null || linkMethod !== flow) return;
    activeFlow.current = null;
    setProblem(code === null ? null : backupLinkProblem(code, linkMethod, flow));
  };

  const { linkEmail, linkGoogle } = useLinkAccount({
    onSuccess: ({ linkMethod }) => {
      settle(null, linkMethod);
    },
    onError: (error, { linkMethod }) => {
      settle(error, linkMethod);
    },
  });

  // Privy types these as returning nothing, but linkGoogle is async at runtime;
  // starting from a resolved promise catches a rejection either way.
  const start = (flow: BackupFlow, link: () => void) => {
    setProblem(null);
    activeFlow.current = flow;
    Promise.resolve()
      .then(link)
      .catch((error: unknown) => {
        settle(privyErrorCodeOf(error), flow);
      });
  };

  return {
    problem,
    addEmail: () => {
      start('email', linkEmail);
    },
    addGoogle: () => {
      start('google', linkGoogle);
    },
    changeEmail: () => {
      setProblem(null);
      Promise.resolve()
        .then(openChangeEmail)
        .catch(() => {
          setProblem('failed');
        });
    },
  };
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
      return null;
    case 'add-email':
      return <Action label={t('addEmail')} onClick={actions.addEmail} />;
    case 'add-google':
      return <Action label={t('addGoogle')} onClick={actions.addGoogle} />;
    case 'same-address':
      return (
        <>
          <p className="text-sm">{t('sameAddress')}</p>
          <Action label={t('changeEmail')} onClick={actions.changeEmail} />
        </>
      );
  }
}

function Action({ label, onClick }: { readonly label: string; readonly onClick: () => void }) {
  return (
    <button type="button" className={`${SECONDARY_BUTTON} self-start`} onClick={onClick}>
      {label}
    </button>
  );
}
