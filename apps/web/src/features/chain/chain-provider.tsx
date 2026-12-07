'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { createBrowserChain, type BrowserChain } from './browser-chain';
import { allowedRpcUrls } from './endpoints';

const ChainContext = createContext<BrowserChain | null>(null);

interface ChainProviderProps {
  /** The endpoints the server read for this request (endpoints.ts), in order. */
  readonly rpcUrls: readonly string[];
  readonly children: ReactNode;
}

/**
 * The browser's own Solana connection for the signed-in view. The page
 * reads the endpoint list on the server per request and passes it down, so
 * it always matches the origins the page's Content-Security-Policy allows.
 */
export function ChainProvider({ rpcUrls, children }: ChainProviderProps) {
  // Filtered again here against the compiled allowlist: a tampered prop can't add an endpoint.
  // A new list (another request's) gets a new connection; a re-render does not.
  const key = allowedRpcUrls(rpcUrls).join(',');
  const chain = useMemo(() => createBrowserChain(key === '' ? [] : key.split(',')), [key]);
  return <ChainContext value={chain}>{children}</ChainContext>;
}

/** The connection of the ChainProvider above. */
export function useBrowserChain(): BrowserChain {
  const chain = useContext(ChainContext);
  if (chain === null) throw new Error('useBrowserChain needs a ChainProvider above it.');
  return chain;
}
