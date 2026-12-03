'use client';

import { PrivyProvider } from '@privy-io/react-auth';
import type { ReactNode } from 'react';
import { buildPrivyConfig } from './privy-config';

// One object for the app's lifetime, so Privy never sees a "new" config on a re-render.
const PRIVY_CONFIG = buildPrivyConfig();

interface AuthProviderProps {
  readonly appId: string;
  readonly clientId?: string;
  readonly children: ReactNode;
}

/** Wraps the app in Privy. The layout reads the IDs on the server, per request, and passes them in. */
export function AuthProvider({ appId, clientId, children }: AuthProviderProps) {
  return (
    <PrivyProvider appId={appId} clientId={clientId} config={PRIVY_CONFIG}>
      {children}
    </PrivyProvider>
  );
}
