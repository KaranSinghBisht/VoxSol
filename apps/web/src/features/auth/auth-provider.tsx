'use client';

import { PrivyProvider } from '@privy-io/react-auth';
import { useTranslations } from 'next-intl';
import { useMemo, type ReactNode } from 'react';
import { buildPrivyConfig } from './privy-config';

interface AuthProviderProps {
  readonly appId: string;
  readonly clientId?: string;
  readonly children: ReactNode;
}

/**
 * Wraps the signed-in screens in Privy. The home page reads the IDs on the
 * server, per request, and they reach here through privy-account.tsx, which
 * loads only when Privy is needed.
 */
export function AuthProvider({ appId, clientId, children }: AuthProviderProps) {
  const t = useTranslations('PrivySheet');
  const landingHeader = t('header');
  const loginMessage = t('message');
  // One object per language, so Privy never sees a "new" config on a re-render.
  const config = useMemo(
    () => buildPrivyConfig({ landingHeader, loginMessage }),
    [landingHeader, loginMessage],
  );
  return (
    <PrivyProvider appId={appId} clientId={clientId} config={config}>
      {children}
    </PrivyProvider>
  );
}
