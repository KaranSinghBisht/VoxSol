'use client';

import { useLogin, usePrivy } from '@privy-io/react-auth';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChainProvider } from '@/features/chain/chain-provider';
import { AuthProvider } from './auth-provider';
import type { InAppNoticeState } from './in-app-browser';
import { SessionReportsProvider } from './session-reports';
import { rememberSignedIn } from './signed-in-flag';
import { SignedInView } from './signed-in-view';

export interface PrivyAccountProps {
  readonly appId: string;
  readonly clientId?: string;
  /** The browser's own Solana RPC endpoints, for the transaction check. */
  readonly rpcUrls: readonly string[];
  /** Open Privy's login as soon as it is ready: "Sign in" was tapped before it loaded. */
  readonly openLogin: boolean;
  /** The in-app browser guess from the request. Signed-in screens ignore it. */
  readonly inApp: InAppNoticeState;
  /** False where Privy does not serve. Signed-in screens ignore it. */
  readonly regionAllowed: boolean;
  /** Told whether someone is signed in, each time Privy's answer is new. */
  readonly onSignedInChange: (signedIn: boolean) => void;
}

/**
 * Privy and every screen that needs it: balances, the wallet with sign-out,
 * and the safety checklist. Only use-privy-account.ts imports this, with a
 * dynamic import, so none of it is in the page's first download.
 */
export function PrivyAccount({
  appId,
  clientId,
  rpcUrls,
  openLogin,
  inApp,
  regionAllowed,
  onSignedInChange,
}: PrivyAccountProps) {
  return (
    <AuthProvider appId={appId} clientId={clientId}>
      <ChainProvider rpcUrls={rpcUrls}>
        <Account
          openLogin={openLogin}
          inApp={inApp}
          regionAllowed={regionAllowed}
          onSignedInChange={onSignedInChange}
        />
      </ChainProvider>
    </AuthProvider>
  );
}

function Account({
  openLogin,
  inApp,
  regionAllowed,
  onSignedInChange,
}: Pick<PrivyAccountProps, 'openLogin' | 'inApp' | 'regionAllowed' | 'onSignedInChange'>) {
  const { ready, authenticated, user, logout } = usePrivy();
  const [loginPending, setLoginPending] = useState(openLogin);
  // Privy also reports here a user who was already signed in when it
  // started, so a "Sign in" tapped before it loaded doesn't open a login
  // later, after a sign-out.
  const loginEvents = useMemo(
    () => ({
      onComplete: () => {
        setLoginPending(false);
      },
    }),
    [],
  );
  useLogin(loginEvents);

  useEffect(() => {
    if (!ready) return;
    rememberSignedIn(authenticated);
    onSignedInChange(authenticated);
  }, [ready, authenticated, onSignedInChange]);

  const loginOpened = useCallback(() => {
    setLoginPending(false);
  }, []);
  // The login opens from the signed-out view once the sign-out has landed:
  // Privy's login() refuses while the user it last saw is still signed in.
  const signInAgain = useCallback(
    () =>
      logout().then(() => {
        setLoginPending(true);
      }),
    [logout],
  );

  // Every card shares what the server said about the session.
  return (
    <SessionReportsProvider userId={ready && authenticated ? user?.id : undefined}>
      <SignedInView
        loginPending={loginPending}
        inApp={inApp}
        regionAllowed={regionAllowed}
        onLoginOpened={loginOpened}
        onSignInAgain={signInAgain}
      />
    </SessionReportsProvider>
  );
}
