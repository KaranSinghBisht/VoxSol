'use client';

import { usePrivy } from '@privy-io/react-auth';
import { SafetyChecklist } from '@/features/account-safety/safety-checklist';
import { OnboardingGate } from '@/features/onboarding/onboarding-gate';
import { PortfolioCard } from '@/features/portfolio/portfolio-card';
import { SignatureSupportNotice } from '@/features/signing/signature-support-notice';
import { SessionPanel, type SessionPanelProps } from './session-panel';

/**
 * The account's screens. Signed out, the session panel offers "Sign in"
 * and the other cards render nothing. Signed in: a notice on a browser that
 * can't verify signatures; the first-use screen while the server says it is
 * required; otherwise balances, the wallet with sign-out, and the safety
 * checklist. The tree keeps its shape across sign-in and sign-out, so the
 * session panel isn't remounted (it returns focus to "Sign in").
 */
export function SignedInView(props: SessionPanelProps) {
  const { ready, authenticated } = usePrivy();
  const signedIn = ready && authenticated;
  return (
    <>
      {signedIn && <SignatureSupportNotice />}
      <OnboardingGate active={signedIn}>
        <PortfolioCard />
        <SessionPanel {...props} />
        <SafetyChecklist />
      </OnboardingGate>
    </>
  );
}
