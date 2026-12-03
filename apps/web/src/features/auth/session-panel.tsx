'use client';

import { useLogin, usePrivy, type PrivyErrorCode } from '@privy-io/react-auth';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { ReceiveQr } from '@/features/receive/receive-qr';
import { CARD, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import { findEmbeddedSolanaWallet } from './embedded-wallet';
import { useServerSession } from './use-server-session';
import { WalletAddress } from './wallet-address';

/**
 * PrivyErrorCode.USER_EXITED_AUTH_FLOW: the user closed the sign-in modal.
 * Privy declares that enum in its types but doesn't export it at runtime, so
 * this compares the string, and `satisfies` breaks the build if Privy drops it.
 */
const USER_CLOSED_MODAL = 'exited_auth_flow' satisfies `${PrivyErrorCode}`;

/** Sign-in on the home page: sign in, or see your wallet, add money to it and sign out. */
export function SessionPanel() {
  return (
    <section className={CARD}>
      <SessionState />
    </section>
  );
}

function SessionState() {
  const t = useTranslations('Auth');
  const { ready, authenticated, error } = usePrivy();
  // Set once a session has existed in this page view, so signing out can
  // return focus to "Sign in" while a fresh visit leaves focus alone.
  const hadSession = useRef(false);

  useEffect(() => {
    if (authenticated) hadSession.current = true;
  }, [authenticated]);

  if (!ready) {
    // Privy reports a failed start here, such as a blocked network.
    if (error) return <p role="alert">{t('serverError')}</p>;
    return (
      <p role="status" className="text-muted-foreground">
        {t('loading')}
      </p>
    );
  }
  return authenticated ? <SignedIn /> : <SignedOut hadSession={hadSession} />;
}

function SignedOut({ hadSession }: { readonly hadSession: RefObject<boolean> }) {
  const t = useTranslations('Auth');
  const [failed, setFailed] = useState(false);
  const signInButton = useRef<HTMLButtonElement>(null);
  const { login } = useLogin({
    onError: (error) => {
      const code: string = error;
      setFailed(code !== USER_CLOSED_MODAL);
    },
  });

  useEffect(() => {
    if (hadSession.current) signInButton.current?.focus();
  }, [hadSession]);

  return (
    <>
      <p className="text-muted-foreground">{t('signInHint')}</p>
      <button
        ref={signInButton}
        type="button"
        className={PRIMARY_BUTTON}
        onClick={() => {
          setFailed(false);
          login();
        }}
      >
        {t('signIn')}
      </button>
      {failed && <p role="alert">{t('signInFailed')}</p>}
    </>
  );
}

function SignedIn() {
  const t = useTranslations('Auth');
  const tReceive = useTranslations('Receive');
  const { user, logout } = usePrivy();
  const session = useServerSession(user?.id);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const wallet = findEmbeddedSolanaWallet(user);

  const signOut = () => {
    setSignOutFailed(false);
    logout().catch(() => {
      setSignOutFailed(true);
    });
  };

  return (
    <>
      <h2 className="text-lg font-semibold">{tReceive('title')}</h2>
      {wallet ? (
        <>
          <WalletAddress address={wallet.address} />
          <ReceiveQr address={wallet.address} />
        </>
      ) : (
        <p role="status">{t('walletPending')}</p>
      )}
      {(session.state === 'failed' || session.state === 'retrying') && (
        <SessionCheckFailed retrying={session.state === 'retrying'} onRetry={session.retry} />
      )}
      {signOutFailed && <p role="alert">{t('signOutFailed')}</p>}
      <button type="button" className={`${SECONDARY_BUTTON} self-start`} onClick={signOut}>
        {t('signOut')}
      </button>
    </>
  );
}

interface SessionCheckFailedProps {
  readonly retrying: boolean;
  readonly onRetry: () => void;
}

/**
 * The failed check and its "Try again" button. The button stays mounted while
 * the retry runs (aria-disabled rather than disabled or removed), so keyboard
 * focus stays on it instead of falling back to the page.
 */
function SessionCheckFailed({ retrying, onRetry }: SessionCheckFailedProps) {
  const t = useTranslations('Auth');
  return (
    <div className="flex flex-wrap items-center gap-3">
      {retrying ? <p role="status">{t('checking')}</p> : <p role="alert">{t('serverError')}</p>}
      <button
        type="button"
        className={`${SECONDARY_BUTTON} aria-disabled:opacity-60`}
        aria-disabled={retrying}
        onClick={() => {
          if (!retrying) onRetry();
        }}
      >
        {t('retry')}
      </button>
    </div>
  );
}
