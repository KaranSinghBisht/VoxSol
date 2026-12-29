'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, useSyncExternalStore, type ComponentType } from 'react';
import { withAllWords } from '@/i18n/all-words';
import { browserStorage } from '@/ui/browser-storage';
import type { ConsentAccountProps } from './consent-account';
import {
  sessionRequestMemory,
  takeRequest,
  type FragmentRequest,
  type RequestMemory,
} from './request-fragment';

/** Why /oauth/authorize sent the browser here without a request, as fixed message keys. */
export const PAGE_ERRORS = ['unknown_client', 'invalid_redirect', 'invalid_request'] as const;
export type PageError = (typeof PAGE_ERRORS)[number];

interface ConnectPageProps {
  readonly appId: string;
  readonly clientId?: string;
  /** Set when authorization refused the request before it could reach a client. */
  readonly error: PageError | null;
}

type Found =
  | { readonly kind: 'pending' }
  | { readonly kind: 'none' }
  | {
      readonly kind: 'request';
      readonly request: FragmentRequest;
      readonly memory: RequestMemory;
    };

let found: Found | null = null;

/**
 * The request in this tab: from the fragment (then removed from the
 * address bar) or kept from before a sign-in. Read once per page load, so
 * every render sees the same answer (useSyncExternalStore needs that).
 */
function readRequestOnce(): Found {
  found ??= findRequest();
  return found;
}

const PENDING: Found = { kind: 'pending' };

/** Nothing to subscribe to: the request is read once. */
function subscribeToNothing(): () => void {
  return () => undefined;
}

function pendingOnServer(): Found {
  return PENDING;
}

/** Without storage the fragment alone holds the request, for this page only. */
const NOT_KEPT: RequestMemory = {
  read: () => null,
  write: () => undefined,
  clear: () => undefined,
};

function findRequest(): Found {
  const storage = browserStorage('sessionStorage');
  const memory = storage === null ? NOT_KEPT : sessionRequestMemory(storage);
  const request = takeRequest(window.location.hash, memory);
  if (window.location.hash !== '') {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }
  return request === null ? { kind: 'none' } : { kind: 'request', request, memory };
}

/**
 * /connect: where Claude's authorization request lands. It renders only in
 * the browser, since the request's handle is in the URL fragment, which
 * never reaches the server. Privy loads with the consent flow, in chunks
 * of their own, only on this page.
 */
export function ConnectPage({ appId, clientId, error }: ConnectPageProps) {
  const t = useTranslations('Connect');
  const auth = useTranslations('Auth');
  const locale = useLocale();
  // Pending on the server and while hydrating: the fragment exists only in the browser.
  const page = useSyncExternalStore(subscribeToNothing, readRequestOnce, pendingOnServer);
  const [Account, setAccount] = useState<ComponentType<ConsentAccountProps> | null | 'failed'>(
    null,
  );

  const wanted = page.kind === 'request';
  useEffect(() => {
    // Said again for the bundler, which then keeps Privy out of the server's copy of this page.
    if (!wanted || typeof window === 'undefined') return;
    let current = true;
    withAllWords(locale, () =>
      import('./consent-account').then((module) => module.ConsentAccount),
    ).then(
      (Loaded) => {
        if (current) setAccount(() => Loaded);
      },
      () => {
        if (current) setAccount('failed');
      },
    );
    return () => {
      current = false;
    };
  }, [wanted, locale]);

  if (error !== null) return <p role="alert">{t(`pageError.${error}`)}</p>;
  if (page.kind === 'none') return <p role="alert">{t('noRequest')}</p>;
  if (page.kind === 'pending' || Account === null) {
    return <p role="status">{auth('loading')}</p>;
  }
  if (Account === 'failed') return <p role="alert">{auth('serverError')}</p>;
  return <Account appId={appId} clientId={clientId} request={page.request} memory={page.memory} />;
}
