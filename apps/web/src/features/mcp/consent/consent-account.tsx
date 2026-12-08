'use client';

import { usePrivy } from '@privy-io/react-auth';
import { useTranslations } from 'next-intl';
import { AuthProvider } from '@/features/auth/auth-provider';
import { RetryNotice } from '@/features/auth/retry-notice';
import { SignInPrompt } from '@/features/auth/sign-in-prompt';
import { Link } from '@/i18n/navigation';
import { CARD, SECONDARY_BUTTON } from '@/ui/styles';
import { ConsentScreenView } from './consent-screen';
import type { HandleMemory } from './request-handle';
import { useConsent } from './use-consent';

export interface ConsentAccountProps {
  readonly appId: string;
  readonly clientId?: string;
  readonly handle: string;
  readonly memory: HandleMemory;
}

/**
 * Privy and the consent flow, loaded together only on this page (by
 * connect-page.tsx, with a dynamic import). Signed out, the page asks the
 * user to sign in first; Privy's sign-in stays on this page, and the
 * handle waits in session storage, so the same request comes back.
 */
export function ConsentAccount({ appId, clientId, handle, memory }: ConsentAccountProps) {
  return (
    <AuthProvider appId={appId} clientId={clientId}>
      <ConsentGate handle={handle} memory={memory} />
    </AuthProvider>
  );
}

function ConsentGate({ handle, memory }: Pick<ConsentAccountProps, 'handle' | 'memory'>) {
  const t = useTranslations('Connect');
  const auth = useTranslations('Auth');
  const { ready, authenticated, login } = usePrivy();
  if (!ready) {
    return (
      <p role="status" className="text-muted-foreground">
        {auth('loading')}
      </p>
    );
  }
  if (!authenticated) {
    return (
      <section className={CARD}>
        <p className="font-medium">{t('signInFirst')}</p>
        <SignInPrompt
          onSignIn={() => {
            login();
          }}
        />
      </section>
    );
  }
  return <SignedInConsent handle={handle} memory={memory} />;
}

function SignedInConsent({ handle, memory }: Pick<ConsentAccountProps, 'handle' | 'memory'>) {
  const t = useTranslations('Connect');
  const auth = useTranslations('Auth');
  const { state, decide, retry } = useConsent(handle, memory);
  switch (state.phase) {
    case 'loading':
      return <p role="status">{auth('loading')}</p>;
    case 'failed':
      return (
        <section className={CARD}>
          <RetryNotice
            message={auth('serverError')}
            retryingMessage={auth('loading')}
            retrying={false}
            onRetry={retry}
          />
        </section>
      );
    case 'unknown':
      return <Notice text={t('unknown')} />;
    case 'onboarding':
      return <Notice text={t('onboarding')} home />;
    default:
      return <ConsentScreenView state={state} decide={decide} />;
  }
}

/** A sentence, and optionally the way home. */
export function Notice({ text, home = false }: { readonly text: string; readonly home?: boolean }) {
  const t = useTranslations('Connect');
  return (
    <section className={CARD}>
      <p role="alert">{text}</p>
      {home && (
        <Link href="/" className={`${SECONDARY_BUTTON} self-start`}>
          {t('home')}
        </Link>
      )}
    </section>
  );
}
