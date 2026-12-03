'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { PRIMARY_BUTTON } from '@/ui/styles';
import { PrivyGuide } from './privy-guide';

type SignInAgainState = 'idle' | 'busy' | 'failed';

interface SessionEndedProps {
  /** Signs out, then opens Privy's login. Rejects if the sign-out fails. */
  readonly onSignInAgain: () => Promise<void>;
}

/**
 * VoxSol's server no longer accepts this session (it answered 401, or the
 * token named someone else), though Privy in this tab still holds it.
 * "Sign in again" clears it and opens a fresh login.
 *
 * The control in use when the session ended can vanish with it, such as
 * the portfolio's Refresh button or currency select, since the portfolio
 * hides itself. Focus would then fall back to the page, so "Sign in again"
 * takes it; focus anywhere else stays where it is.
 */
export function SessionEnded({ onSignInAgain }: SessionEndedProps) {
  const t = useTranslations('Auth');
  const [state, setState] = useState<SignInAgainState>('idle');
  const busy = state === 'busy';
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const focused = document.activeElement;
    if (focused === null || focused === document.body) button.current?.focus();
  }, []);

  const signInAgain = () => {
    setState('busy');
    // On success this view goes away with the session, so only a failure needs a state.
    onSignInAgain().then(
      () => {
        setState('idle');
      },
      () => {
        setState('failed');
      },
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <p role="alert">{t('sessionEnded')}</p>
      <PrivyGuide screen="signIn">
        {(describedBy) => (
          <button
            ref={button}
            type="button"
            className={`${PRIMARY_BUTTON} self-start aria-disabled:opacity-60`}
            aria-disabled={busy}
            aria-describedby={describedBy}
            onClick={() => {
              if (!busy) signInAgain();
            }}
          >
            {t('signInAgain')}
          </button>
        )}
      </PrivyGuide>
      {state === 'failed' && <p role="alert">{t('signInFailed')}</p>}
    </div>
  );
}
