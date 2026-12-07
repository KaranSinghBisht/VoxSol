'use client';

import { usePrivy } from '@privy-io/react-auth';
import { useState } from 'react';
import { SafetyChecklist } from '@/features/account-safety/safety-checklist';
import { ContactsSection } from '@/features/contacts/contacts-section';
import { OnboardingGate } from '@/features/onboarding/onboarding-gate';
import { PortfolioCard } from '@/features/portfolio/portfolio-card';
import { SignatureSupportNotice } from '@/features/signing/signature-support-notice';
import { findEmbeddedSolanaWallet } from './embedded-wallet';
import { SectionSwitch, type Section } from './section-switch';
import { SessionPanel, type SessionPanelProps } from './session-panel';
import { useSessionReports } from './session-reports';

/**
 * The account's screens. Signed out, the session panel offers "Sign in"
 * and the other cards render nothing. Signed in: a notice on a browser that
 * can't verify signatures; the first-use screen while the server says it is
 * required; otherwise a switch between the home cards (balances, the
 * wallet with sign-out, the safety checklist) and the address book, once
 * the wallet exists. A refused session always shows the home cards, where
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
        {canSwitch && section === 'contacts' ? (
          <ContactsSection />
        ) : (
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
