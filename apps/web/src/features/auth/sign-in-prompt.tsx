'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode, Ref } from 'react';
import { SignInAgreement } from '@/features/legal/sign-in-agreement';
import { PRIMARY_BUTTON } from '@/ui/styles';
import { BetaNotice } from './beta-notice';
import { PrivyGuide } from './privy-guide';

interface SignInPromptProps {
  readonly onSignIn: () => void;
  /**
   * True while Privy loads after the tap. The button stays mounted
   * (aria-disabled, not disabled), so keyboard focus stays on it.
   */
  readonly pending?: boolean;
  readonly buttonRef?: Ref<HTMLButtonElement>;
  /** An alert under the button, such as a failed sign-in. */
  readonly children?: ReactNode;
}

/**
 * "Sign in" and its hint, then the invite-only notice. Both signed-out views
 * use it: the one shown before Privy loads, and Privy's own once it has.
 */
export function SignInPrompt({
  onSignIn,
  pending = false,
  buttonRef,
  children,
}: SignInPromptProps) {
  const t = useTranslations('Auth');
  return (
    <>
      <PrivyGuide screen="signIn">
        {(describedBy) => (
          <button
            ref={buttonRef}
            type="button"
            className={`${PRIMARY_BUTTON} min-h-14 text-lg aria-disabled:opacity-60`}
            aria-disabled={pending}
            aria-describedby={describedBy}
            onClick={() => {
              if (!pending) onSignIn();
            }}
          >
            {t('signIn')}
          </button>
        )}
      </PrivyGuide>
      {pending && <p role="status">{t('loading')}</p>}
      {children}
      <p>{t('signInHint')}</p>
      <BetaNotice />
      <SignInAgreement />
    </>
  );
}
