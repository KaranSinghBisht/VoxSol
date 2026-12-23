'use client';

import { usePrivy } from '@privy-io/react-auth';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { SafetyChecklist } from '@/features/account-safety/safety-checklist';
import { PrivyGuide } from '@/features/auth/privy-guide';
import { SUPPORT_EMAIL, supportLink } from '@/features/auth/support-email';
import type { Signer } from '@/features/signing/use-signer';
import { CARD, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import { FirstUseBoxes } from './first-use-boxes';
import { allTicked, type FirstUseProblem, type FirstUseState } from './first-use-flow';
import { useFirstUse } from './use-first-use';

/**
 * The short screen a new user sees before anything else: tick three
 * statements (18 or older, the Terms, the privacy notice), then sign them
 * with the passkey. The signed statement goes to the server, which keeps it
 * as the record of acceptance. `onDone` once it is stored. Without a
 * passkey or authenticator app nothing can be signed, so the safety
 * checklist that enrolls one shows right below.
 */
export function FirstUseScreen({ onDone }: { readonly onDone: () => void }) {
  const { signerStatus, ...firstUse } = useFirstUse(onDone);
  return (
    <>
      <FirstUseCard {...firstUse} signerStatus={signerStatus} />
      {signerStatus === 'no-mfa' && <SafetyChecklist />}
    </>
  );
}

function FirstUseCard({
  state,
  dispatch,
  signerStatus,
  canConfirm,
  confirm,
}: ReturnType<typeof useFirstUse>) {
  const t = useTranslations('Onboarding');
  const titleId = useId();
  const { logout } = usePrivy();

  return (
    <section aria-labelledby={titleId} className={CARD}>
      <h2 id={titleId} className="wide text-xl leading-snug">
        {t('title')}
      </h2>
      <p className="text-muted-foreground">{t('intro')}</p>
      <FirstUseBoxes
        ticks={state.ticks}
        enabled={state.phase === 'ticking'}
        onTick={(box, ticked) => {
          dispatch({ type: 'tick', box, ticked });
        }}
      />
      <PrivyGuide screen="approve">
        {(describedBy) => (
          <button
            type="button"
            className={`${PRIMARY_BUTTON} self-start aria-disabled:opacity-60`}
            aria-disabled={!canConfirm}
            aria-describedby={describedBy}
            onClick={confirm}
          >
            {t('confirm')}
          </button>
        )}
      </PrivyGuide>
      <FirstUseStatus state={state} signerStatus={signerStatus} />
      <button
        type="button"
        className={`${SECONDARY_BUTTON} self-start`}
        onClick={() => {
          void logout();
        }}
      >
        {t('signOut')}
      </button>
    </section>
  );
}

interface FirstUseStatusProps {
  readonly state: FirstUseState;
  readonly signerStatus: Signer['status'];
}

/** What is happening now, what went wrong, or what is still missing. */
function FirstUseStatus({ state, signerStatus }: FirstUseStatusProps) {
  const t = useTranslations('Onboarding');
  const tFailure = useTranslations('SigningFailure');
  if (state.phase === 'blocked') {
    return (
      <p role="alert">{t.rich('problems.blocked', { email: SUPPORT_EMAIL, link: supportLink })}</p>
    );
  }
  if (state.phase !== 'ticking') return <p role="status">{t(state.phase)}</p>;
  if (state.problem !== null) return <ProblemAlert problem={state.problem} />;
  if (signerStatus === 'unsupported') return <p role="alert">{tFailure('not_supported')}</p>;
  if (signerStatus === 'no-mfa') return <p role="alert">{tFailure('mfa_not_enrolled')}</p>;
  if (signerStatus !== 'ready') return <p role="status">{t('preparing')}</p>;
  return allTicked(state.ticks) ? null : <p className="text-sm">{t('tickAll')}</p>;
}

function ProblemAlert({ problem }: { readonly problem: FirstUseProblem }) {
  const tFailure = useTranslations('SigningFailure');
  const t = useTranslations('Onboarding');
  if (problem.step === 'sign') return <p role="alert">{tFailure(problem.failure)}</p>;
  // The flow ends in its own `blocked` phase; this only keeps the type whole.
  if (problem.problem === 'blocked') {
    return (
      <p role="alert">{t.rich('problems.blocked', { email: SUPPORT_EMAIL, link: supportLink })}</p>
    );
  }
  return <p role="alert">{t(`problems.${problem.problem}`)}</p>;
}
