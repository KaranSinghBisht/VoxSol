'use client';

import { usePrivy } from '@privy-io/react-auth';
import { SafetyChecklist } from '@/features/account-safety/safety-checklist';
import { PortfolioCard } from '@/features/portfolio/portfolio-card';
import { SignatureSupportNotice } from '@/features/signing/signature-support-notice';
import { SessionPanel, type SessionPanelProps } from './session-panel';

/**
 * The account's screens. Signed out, the session panel offers "Sign in"
 * and the other cards render nothing. Signed in: a notice on a browser that
 * can't verify signatures, then balances, the wallet with sign-out, and
 * the safety checklist.
 */
export function SignedInView(props: SessionPanelProps) {
  const { ready, authenticated } = usePrivy();
  return (
    <>
      {ready && authenticated && <SignatureSupportNotice />}
      <PortfolioCard />
      <SessionPanel {...props} />
      <SafetyChecklist />
    </>
  );
}
