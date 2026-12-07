'use client';

import { usePrivy } from '@privy-io/react-auth';
import { useTranslations } from 'next-intl';
import { lazy, Suspense, useState } from 'react';
import { SafetyChecklist } from '@/features/account-safety/safety-checklist';
import { ContactsSection } from '@/features/contacts/contacts-section';
import { OnboardingGate } from '@/features/onboarding/onboarding-gate';
import { PortfolioCard } from '@/features/portfolio/portfolio-card';
import { SignatureSupportNotice } from '@/features/signing/signature-support-notice';
import { findEmbeddedSolanaWallet } from './embedded-wallet';
import { SectionSwitch, type Section } from './section-switch';
import { SessionPanel, type SessionPanelProps } from './session-panel';
import { useSessionReports } from './session-reports';

/** What Send shows while its code downloads. */
function SendLoading() {
  const t = useTranslations('Auth');
  return (
    <p role="status" className="mt-4 text-muted-foreground">
      {t('loading')}
    </p>
  );
}

/** What Send shows when its code didn't arrive: reloading the page tries again. */
function SendUnreachable() {
  const t = useTranslations('Auth');
  return (
    <p role="alert" className="mt-4">
      {t('serverError')}
    </p>
  );
}

/**
 * Sending, loaded only when the user opens it: its parser, checker and
 * screens stay out of the signed-in view's first download.
 */
const SendSection = lazy(() =>
  import('@/features/send/send-section').then(
    (module) => ({ default: module.SendSection }),
    () => ({ default: SendUnreachable }),
  ),
);

/**
 * The account's screens. Signed out, the session panel offers "Sign in"
 * and the other cards render nothing. Signed in: a notice on a browser that
 * can't verify signatures; the first-use screen while the server says it is
 * required; otherwise a switch between the home cards (balances, the
 * wallet with sign-out, the safety checklist), sending (loaded when first
 * opened) and the address book, once the wallet exists. A refused session always shows the home cards, where
 * the session panel offers "Sign in again". The home cards keep their place
 * in the tree across sign-in and sign-out, so the session panel isn't
 * remounted (it returns focus to "Sign in").
 */
export function SignedInView(props: SessionPanelProps) {
  const { ready, authenticated, user } = usePrivy();
  const { refusedUserId } = useSessionReports();
  // The section belongs to one user: the next sign-in starts at home.
  const [chosen, setChosen] = useState<{ userId: string; section: Section } | null>(null);
  const signedIn = ready && authenticated && user !== null;
  const section = signedIn && chosen?.userId === user.id ? chosen.section : 'home';
  const canSwitch =
    signedIn && findEmbeddedSolanaWallet(user) !== null && refusedUserId !== user.id;

  return (
    <>
      {signedIn && <SignatureSupportNotice />}
      <OnboardingGate active={signedIn}>
        {canSwitch && (
          <SectionSwitch
            value={section}
            onChange={(next) => {
              setChosen({ userId: user.id, section: next });
            }}
          />
        )}
        {canSwitch && section === 'send' && (
          <Suspense fallback={<SendLoading />}>
            <SendSection />
          </Suspense>
        )}
        {canSwitch && section === 'contacts' && <ContactsSection />}
        {(!canSwitch || section === 'home') && (
          <>
            <PortfolioCard />
            <SessionPanel {...props} />
            <SafetyChecklist />
          </>
        )}
      </OnboardingGate>
    </>
  );
}
