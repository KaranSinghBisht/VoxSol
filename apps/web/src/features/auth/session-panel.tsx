'use client';

import { useLogin, usePrivy } from '@privy-io/react-auth';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { CARD, SECONDARY_BUTTON } from '@/ui/styles';
import type { InAppNoticeState } from './in-app-browser';
import { InAppNotice } from './in-app-notice';
import { RegionNotice } from './region-notice';
import { RetryNotice } from './retry-notice';
import { signedOutEntry } from './signed-out-entry';
import { SessionEnded } from './session-ended';
import { signInProblemAfter, type SignInProblem } from './sign-in-error';
import { SignInPrompt } from './sign-in-prompt';
import { SUPPORT_EMAIL, supportLink } from './support-email';
import { useServerSession, type ServerSession } from './use-server-session';
import { WalletPanel } from './wallet-panel';

export interface SessionPanelProps {
  /**
   * Open Privy's login as soon as the signed-out view shows: the visitor
   * tapped "Sign in" before Privy had loaded, or tapped "Sign in again".
   */
  readonly loginPending: boolean;
  /** The in-app browser guess. The signed-in wallet never shows it. */
  readonly inApp: InAppNoticeState;
  /** False where Privy does not serve. The signed-in wallet never shows it. */
  readonly regionAllowed: boolean;
  /** Called once that login has opened, so it opens only once. */
  readonly onLoginOpened: () => void;
  /** Signs out, then opens Privy's login: for a session VoxSol's server refused. */
  readonly onSignInAgain: () => Promise<void>;
}

/** Sign-in on the home page: sign in, or see your wallet, add money to it and sign out. */
export function SessionPanel(props: SessionPanelProps) {
  return (
    <section className={CARD}>
      <SessionState {...props} />
    </section>
  );
}

function SessionState({
  loginPending,
  onLoginOpened,
  onSignInAgain,
  inApp,
  regionAllowed,
}: SessionPanelProps) {
  const t = useTranslations('Auth');
  const { ready, authenticated, error } = usePrivy();
  // Set once a session has existed in this page view, so signing out can
  // return focus to "Sign in" while a fresh visit leaves focus alone.
  const hadSession = useRef(false);

  useEffect(() => {
    if (authenticated) hadSession.current = true;
  }, [authenticated]);

  if (!ready) {
    // Privy reports a failed start here, such as a blocked network or an
    // extension blocking auth.privy.io. A fresh page load gives it a fresh start.
    if (error) {
      return (
        <RetryNotice
          message={t('serverError')}
          retryingMessage={t('loading')}
          retrying={false}
          onRetry={() => {
            window.location.reload();
          }}
        />
      );
    }
    return (
      <p role="status" className="text-muted-foreground">
        {t('loading')}
      </p>
    );
  }
  return authenticated ? (
    <SignedIn onSignInAgain={onSignInAgain} />
  ) : (
    <SignedOutGate
      hadSession={hadSession}
      autoOpen={loginPending}
      onAutoOpened={onLoginOpened}
      inApp={inApp}
      regionAllowed={regionAllowed}
    />
  );
}

interface SignedOutProps {
  readonly hadSession: RefObject<boolean>;
  readonly autoOpen: boolean;
  readonly onAutoOpened: () => void;
  readonly inApp: InAppNoticeState;
  readonly regionAllowed: boolean;
}

/**
 * Region, the in-app notice, or the sign-in button once they continue. A
 * visitor who has already tapped "Sign in" has seen the notice, so the login
 * opens without showing it again.
 */
function SignedOutGate({ inApp, regionAllowed, ...rest }: SignedOutProps) {
  const [continued, setContinued] = useState(rest.autoOpen);
  const entry = signedOutEntry(regionAllowed, inApp.kind, continued);
  if (entry.show === 'region') return <RegionNotice />;
  if (entry.show === 'in-app') {
    return (
      <InAppNotice
        kind={entry.kind}
        pageUrl={inApp.pageUrl}
        onContinue={() => {
          setContinued(true);
        }}
      />
    );
  }
  return <SignedOut {...rest} />;
}

function SignedOut({
  hadSession,
  autoOpen,
  onAutoOpened,
}: Omit<SignedOutProps, 'inApp' | 'regionAllowed'>) {
  const t = useTranslations('Auth');
  const [problem, setProblem] = useState<SignInProblem>('none');
  const signInButton = useRef<HTMLButtonElement>(null);
  const { login } = useLogin({
    onError: (code) => {
      setProblem((current) => signInProblemAfter(current, { kind: 'error', code }));
    },
  });

  useEffect(() => {
    if (hadSession.current) signInButton.current?.focus();
  }, [hadSession]);

  // Opens the login once per request: React's development mode runs effects
  // twice, and the request ends when the parent clears autoOpen.
  const autoOpened = useRef(false);
  useEffect(() => {
    if (!autoOpen) {
      autoOpened.current = false;
      return;
    }
    if (autoOpened.current) return;
    autoOpened.current = true;
    // Focus first, so Privy's modal hands focus back to "Sign in" when it closes.
    signInButton.current?.focus();
    login();
    onAutoOpened();
  }, [autoOpen, login, onAutoOpened]);

  return (
    <SignInPrompt
      buttonRef={signInButton}
      onSignIn={() => {
        setProblem((current) => signInProblemAfter(current, { kind: 'tap' }));
        login();
      }}
    >
      {problem === 'failed' && <p role="alert">{t('signInFailed')}</p>}
      {problem === 'not-invited' && (
        <p role="alert">{t.rich('notInvited', { email: SUPPORT_EMAIL, link: supportLink })}</p>
      )}
    </SignInPrompt>
  );
}

function SignedIn({ onSignInAgain }: { readonly onSignInAgain: () => Promise<void> }) {
  const t = useTranslations('Auth');
  const tReceive = useTranslations('Receive');
  const { user, logout } = usePrivy();
  const session = useServerSession(user?.id);
  const [signOutFailed, setSignOutFailed] = useState(false);

  const signOut = () => {
    setSignOutFailed(false);
    logout().catch(() => {
      setSignOutFailed(true);
    });
  };

  return (
    <>
      <h2
        id="receive"
        tabIndex={-1}
        className="scroll-mt-6 wide text-2xl leading-snug outline-none"
      >
        {tReceive('title')}
      </h2>
      <WalletPanel user={user} />
      <SessionCheck session={session} onSignInAgain={onSignInAgain} />
      {signOutFailed && <p role="alert">{t('signOutFailed')}</p>}
      <button type="button" className={`${SECONDARY_BUTTON} self-start`} onClick={signOut}>
        {t('signOut')}
      </button>
    </>
  );
}

interface SessionCheckProps {
  readonly session: ServerSession;
  readonly onSignInAgain: () => Promise<void>;
}

/** What the server's answer about the session means here: nothing to say, sign in again, or try again. */
function SessionCheck({ session, onSignInAgain }: SessionCheckProps) {
  const t = useTranslations('Auth');
  switch (session.state) {
    case 'checking':
    case 'verified':
      return null;
    case 'signed-out':
      return <SessionEnded onSignInAgain={onSignInAgain} />;
    case 'unavailable':
    case 'retrying':
      return (
        <RetryNotice
          message={t('serverError')}
          retryingMessage={t('checking')}
          retrying={session.state === 'retrying'}
          onRetry={session.retry}
        />
      );
  }
}
