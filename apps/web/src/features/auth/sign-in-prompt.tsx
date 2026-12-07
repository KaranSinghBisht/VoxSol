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
 * The invite-only notice, then "Sign in" and its hint. Both signed-out views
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
      <BetaNotice />
      <p className="text-muted-foreground">{t('signInHint')}</p>
      <PrivyGuide screen="signIn">
        {(describedBy) => (
          <button
            ref={buttonRef}
            type="button"
            className={`${PRIMARY_BUTTON} aria-disabled:opacity-60`}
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
      <SignInAgreement />
      {pending && <p role="status">{t('loading')}</p>}
      {children}
    </>
  );
}
