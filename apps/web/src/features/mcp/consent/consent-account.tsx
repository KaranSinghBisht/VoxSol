'use client';

import { usePrivy } from '@privy-io/react-auth';
import { useTranslations } from 'next-intl';
import { AuthProvider } from '@/features/auth/auth-provider';
import { RetryNotice } from '@/features/auth/retry-notice';
import { SignInPrompt } from '@/features/auth/sign-in-prompt';
import { Link } from '@/i18n/navigation';
import { CARD, SECONDARY_BUTTON } from '@/ui/styles';
import { ConsentScreenView } from './consent-screen';
import type { FragmentRequest, RequestMemory } from './request-fragment';
import { useConsent } from './use-consent';

export interface ConsentAccountProps {
  readonly appId: string;
  readonly clientId?: string;
  readonly request: FragmentRequest;
  readonly memory: RequestMemory;
}

/**
 * Privy and the consent flow, loaded together only on this page (by
 * connect-page.tsx, with a dynamic import). Signed out, the page asks the
 * user to sign in first; Privy's sign-in stays on this page, and the
 * request waits in session storage, so the same one comes back.
 */
export function ConsentAccount({ appId, clientId, request, memory }: ConsentAccountProps) {
  return (
    <AuthProvider appId={appId} clientId={clientId}>
      <ConsentGate request={request} memory={memory} />
    </AuthProvider>
  );
}

function ConsentGate({ request, memory }: Pick<ConsentAccountProps, 'request' | 'memory'>) {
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
  return <SignedInConsent request={request} memory={memory} />;
}

function SignedInConsent({ request, memory }: Pick<ConsentAccountProps, 'request' | 'memory'>) {
  const t = useTranslations('Connect');
  const auth = useTranslations('Auth');
  const { state, decide, setAsk, retry } = useConsent(request, memory);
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
    case 'invalid':
      return <Notice text={t('pageError.invalid_request')} />;
    case 'too_many':
      return <Notice text={t('tooMany')} />;
    case 'onboarding':
      return <Notice text={t('onboarding')} home />;
    case 'deleting':
      return <Notice text={t('deleting')} />;
    default:
      return <ConsentScreenView state={state} decide={decide} setAsk={setAsk} />;
  }
}

/** A sentence, and optionally the way home. */
export function Notice({ text, home = false }: { readonly text: string; readonly home?: boolean }) {
  const t = useTranslations('Connect');
  return (
    <section className={CARD}>
      <p role="alert">{text}</p>
      {home && (
        <Link href="/wallet" className={`${SECONDARY_BUTTON} self-start`}>
          {t('home')}
        </Link>
      )}
    </section>
  );
}
