'use client';

import { useTranslations } from 'next-intl';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { CARD } from '@/ui/styles';
import { type InAppNoticeState } from './in-app-browser';
import { InAppNotice } from './in-app-notice';
import { RegionNotice } from './region-notice';
import { RetryNotice } from './retry-notice';
import { signedOutEntry } from './signed-out-entry';
import { showsSignedOutContent } from './signed-out-content';
import { readSignedInFlag } from './signed-in-flag';
import { SignInPrompt } from './sign-in-prompt';
import { usePrivyAccount, type PrivyAccountLoad } from './use-privy-account';

export interface HomeAccountProps {
  readonly appId: string;
  readonly clientId?: string;
  /** The browser's own Solana RPC endpoints, read by the page for this request. */
  readonly rpcUrls: readonly string[];
  /** Set on the server from the user agent, so the first paint does not flash the sign-in button. */
  readonly inApp: InAppNoticeState;
  /** False where Privy does not serve. The signed-in wallet ignores it. */
  readonly regionAllowed: boolean;
  /**
   * Shown above the account to signed-out visitors, and to everyone until
   * this device's signed-in flag is read: what VoxSol is.
   */
  readonly hero?: ReactNode;
  /**
   * Shown under the account card to signed-out visitors only, such as the
   * spoken example. The page renders it on the server and passes it in, so
   * whatever it imports stays out of the browser's bundle.
   */
  readonly signedOutContent?: ReactNode;
}

/**
 * The account part of the home page. Privy is most of the page's
 * JavaScript, so a first visit gets "Sign in" without it: Privy loads, in
 * chunks of its own, when that is tapped, and its login opens as soon as it
 * is ready. A device that signed in before loads Privy at once, to show the
 * wallet without a tap. Nothing here imports Privy.
 *
 * The signed-out content keeps one place in the tree, after the account,
 * so it stays mounted (and keeps speaking) while Privy takes over the card.
 */
export function HomeAccount({
  appId,
  clientId,
  rpcUrls,
  inApp,
  regionAllowed,
  hero,
  signedOutContent,
}: HomeAccountProps) {
  // Null on the server and while hydrating: only the browser knows.
  const signedInBefore = useSyncExternalStore(subscribeToNothing, readSignedInFlag, unknown);
  const [requested, setRequested] = useState(false);
  const [privySignedIn, setPrivySignedIn] = useState<boolean | null>(null);
  const privy = usePrivyAccount(signedInBefore === true || requested);
  const signedOut = showsSignedOutContent({ signedInBefore, requested, privySignedIn });

  return (
    <>
      {(signedOut || signedInBefore === null) && hero}
      {privy.status === 'ready' ? (
        <privy.Account
          appId={appId}
          clientId={clientId}
          rpcUrls={rpcUrls}
          openLogin={requested}
          inApp={inApp}
          regionAllowed={regionAllowed}
          onSignedInChange={setPrivySignedIn}
        />
      ) : (
        <section className={CARD}>
          <BeforePrivy
            signedInBefore={signedInBefore}
            requested={requested}
            privy={privy}
            inApp={inApp}
            regionAllowed={regionAllowed}
            onSignIn={() => {
              setRequested(true);
            }}
          />
        </section>
      )}
      {signedOut && signedOutContent}
    </>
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
  readonly inApp: InAppNoticeState;
  readonly regionAllowed: boolean;
  readonly onSignIn: () => void;
}

/** Region or the in-app way out, for a known signed-out visit only. */
function heldBack(
  signedInBefore: boolean | null,
  requested: boolean,
  continued: boolean,
  regionAllowed: boolean,
  inApp: InAppNoticeState,
  onContinue: () => void,
) {
  if (signedInBefore !== false) return null;
  const entry = signedOutEntry(regionAllowed, inApp.kind, continued || requested);
  if (entry.show === 'region') return <RegionNotice />;
  if (entry.show === 'in-app') {
    return <InAppNotice kind={entry.kind} pageUrl={inApp.pageUrl} onContinue={onContinue} />;
  }
  return null;
}

/**
 * Until Privy is ready: "Loading…" while it isn't known yet whether this
 * device signed in before, "Sign in" on a first visit, and a way to try
 * again if Privy's chunks don't arrive. The tapped button stays on screen
 * while Privy loads (aria-disabled), so keyboard focus stays on it.
 */
function BeforePrivy({
  signedInBefore,
  requested,
  privy,
  inApp,
  regionAllowed,
  onSignIn,
}: BeforePrivyProps) {
  const t = useTranslations('Auth');
  const { status } = privy;
  const [continued, setContinued] = useState(false);
  const held = heldBack(signedInBefore, requested, continued, regionAllowed, inApp, () => {
    setContinued(true);
  });
  if (held !== null) return held;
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
