'use client';

import { useTranslations } from 'next-intl';
import { useState, useSyncExternalStore } from 'react';
import { CARD } from '@/ui/styles';
import { RetryNotice } from './retry-notice';
import { readSignedInFlag } from './signed-in-flag';
import { SignInPrompt } from './sign-in-prompt';
import { usePrivyAccount, type PrivyAccountLoad } from './use-privy-account';

export interface HomeAccountProps {
  readonly appId: string;
  readonly clientId?: string;
}

/**
 * The account part of the home page. Privy is most of the page's
 * JavaScript, so a first visit gets "Sign in" without it: Privy loads, in
 * chunks of its own, when that is tapped, and its login opens as soon as it
 * is ready. A device that signed in before loads Privy at once, to show the
 * wallet without a tap. Nothing here imports Privy.
 */
export function HomeAccount({ appId, clientId }: HomeAccountProps) {
  // Null on the server and while hydrating: only the browser knows.
  const signedInBefore = useSyncExternalStore(subscribeToNothing, readSignedInFlag, unknown);
  const [requested, setRequested] = useState(false);
  const privy = usePrivyAccount(signedInBefore === true || requested);

  if (privy.status === 'ready') {
    const { Account } = privy;
    return <Account appId={appId} clientId={clientId} openLogin={requested} />;
  }
  return (
    <section className={CARD}>
      <BeforePrivy
        signedInBefore={signedInBefore}
        requested={requested}
        privy={privy}
        onSignIn={() => {
          setRequested(true);
        }}
      />
    </section>
  );
}

/** The flag is read once per render; nothing needs a re-render when another tab changes it. */
function subscribeToNothing(): () => void {
  return () => undefined;
}

function unknown(): null {
  return null;
}

interface BeforePrivyProps {
  readonly signedInBefore: boolean | null;
  readonly requested: boolean;
  readonly privy: PrivyAccountLoad;
  readonly onSignIn: () => void;
}

/**
 * Until Privy is ready: "Loading…" while it isn't known yet whether this
 * device signed in before, "Sign in" on a first visit, and a way to try
 * again if Privy's chunks don't arrive. The tapped button stays on screen
 * while Privy loads (aria-disabled), so keyboard focus stays on it.
 */
function BeforePrivy({ signedInBefore, requested, privy, onSignIn }: BeforePrivyProps) {
  const t = useTranslations('Auth');
  const { status } = privy;
  if (requested || signedInBefore === false) {
    return (
      <SignInPrompt
        pending={status === 'loading' || status === 'retrying'}
        onSignIn={status === 'failed' ? privy.retry : onSignIn}
      >
        {status === 'failed' && <p role="alert">{t('serverError')}</p>}
      </SignInPrompt>
    );
  }
  if (status === 'failed' || status === 'retrying') {
    return (
      <RetryNotice
        message={t('serverError')}
        retryingMessage={t('loading')}
        retrying={status === 'retrying'}
        onRetry={privy.retry}
      />
    );
  }
  return (
    <p role="status" className="text-muted-foreground">
      {t('loading')}
    </p>
  );
}
