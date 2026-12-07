'use client';

import { useLogin, usePrivy } from '@privy-io/react-auth';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { SafetyChecklist } from '@/features/account-safety/safety-checklist';
import { ChainProvider } from '@/features/chain/chain-provider';
import { PortfolioCard } from '@/features/portfolio/portfolio-card';
import { AuthProvider } from './auth-provider';
import { SessionPanel } from './session-panel';
import { SessionReportsProvider } from './session-reports';
import { rememberSignedIn } from './signed-in-flag';

export interface PrivyAccountProps {
  readonly appId: string;
  readonly clientId?: string;
  /** The browser's own Solana RPC endpoints, for the transaction check. */
  readonly rpcUrls: readonly string[];
  /** Open Privy's login as soon as it is ready: "Sign in" was tapped before it loaded. */
  readonly openLogin: boolean;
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
  onSignedInChange,
}: PrivyAccountProps) {
  return (
    <AuthProvider appId={appId} clientId={clientId}>
      <ChainProvider rpcUrls={rpcUrls}>
        <Account openLogin={openLogin} onSignedInChange={onSignedInChange} />
      </ChainProvider>
    </AuthProvider>
  );
}

function Account({
  openLogin,
  onSignedInChange,
}: Pick<PrivyAccountProps, 'openLogin' | 'onSignedInChange'>) {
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

  // The portfolio and the session panel share what the server said about the session.
  return (
    <SessionReportsProvider userId={ready && authenticated ? user?.id : undefined}>
      <PortfolioCard />
      <SessionPanel
        loginPending={loginPending}
        onLoginOpened={loginOpened}
        onSignInAgain={signInAgain}
      />
      <SafetyChecklist />
    </SessionReportsProvider>
  );
}
