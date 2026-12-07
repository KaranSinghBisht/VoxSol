'use client';

import { PrivyProvider } from '@privy-io/react-auth';
import { useTranslations } from 'next-intl';
import { useMemo, useState, type ReactNode } from 'react';
import { readPageNonce } from '@/security/page-nonce';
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
 *
 * This renders only in the browser, after that load, so the CSP nonce is
 * read from the page here: nothing on the server renders it, and the nonce
 * appears nowhere new.
 */
export function AuthProvider({ appId, clientId, children }: AuthProviderProps) {
  const t = useTranslations('PrivySheet');
  const landingHeader = t('header');
  const loginMessage = t('message');
  // Read once: the page's nonce stays the same until the next full load.
  const [scriptNonce] = useState(readPageNonce);
  // One object per language, so Privy never sees a "new" config on a re-render.
  const config = useMemo(
    () => buildPrivyConfig({ landingHeader, loginMessage }, scriptNonce),
    [landingHeader, loginMessage, scriptNonce],
  );
  return (
    <PrivyProvider appId={appId} clientId={clientId} config={config}>
      {children}
    </PrivyProvider>
  );
}
