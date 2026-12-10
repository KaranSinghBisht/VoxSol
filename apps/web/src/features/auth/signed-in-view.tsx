'use client';

import { usePrivy } from '@privy-io/react-auth';
import { useTranslations } from 'next-intl';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { SafetyChecklist } from '@/features/account-safety/safety-checklist';
import { ActivitySection } from '@/features/activity/activity-section';
import { ContactsSection } from '@/features/contacts/contacts-section';
import { ConnectedAppsCard } from '@/features/mcp/apps/connected-apps-card';
import { OnboardingGate } from '@/features/onboarding/onboarding-gate';
import { PortfolioCard } from '@/features/portfolio/portfolio-card';
import type { SendController } from '@/features/send/send-controller';
import { createSendSlot, type SendSlot } from '@/features/send/send-slot';
import { SignatureSupportNotice } from '@/features/signing/signature-support-notice';
import type { SwapController } from '@/features/swap/swap-controller';
import { useVoiceEntry, VoiceSectionEntry } from '@/features/voice/voice-entry';
import { VoiceStatusProvider } from '@/features/voice/voice-status';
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

/** Swapping, loaded only when the user opens it, like sending. */
const SwapSection = lazy(() =>
  import('@/features/swap/swap-section').then(
    (module) => ({ default: module.SwapSection }),
    () => ({ default: SendUnreachable }),
  ),
);

/** One slot per wallet: a new wallet, or signing out, disposes the old one's controller. */
function useSlot<T extends { dispose: () => void }>(wallet: string | null): SendSlot<T> {
  const slot = useMemo(() => createSendSlot<T>(wallet), [wallet]);
  useEffect(
    () => () => {
      slot.empty();
    },
    [slot],
  );
  return slot;
}

/**
 * The account's screens. Signed out, the session panel offers "Sign in"
 * and the other cards render nothing. Signed in: a notice on a browser that
 * can't verify signatures; the first-use screen while the server says it is
 * required; otherwise a switch between the home cards (balances, the
 * wallet with sign-out, the safety checklist), sending (loaded when first
 * opened), swapping (likewise), activity and the address book, once the
 * wallet exists. The send and swap controllers are kept here, above the
 * switch, one per wallet, so a send or swap in progress goes on while
 * another section shows. A refused session always shows the home cards, where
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
  const wallet = signedIn ? (findEmbeddedSolanaWallet(user)?.address ?? null) : null;
  const canSwitch = signedIn && wallet !== null && refusedUserId !== user.id;
  const sendSlot = useSlot<SendController>(wallet);
  const swapSlot = useSlot<SwapController>(wallet);
  // Shown only when the server says voice is on (features/voice/README.md).
  // The hand-off carries the heard words to Send or Swap, and the status
  // decides whether an approval sheet speaks in the AI voice or the browser's.
  const voice = useVoiceEntry(canSwitch ? user.id : null, setChosen);
  const section = voice.shown(signedIn && chosen?.userId === user.id ? chosen.section : 'home');

  return (
    <VoiceStatusProvider status={voice.status}>
      {signedIn && <SignatureSupportNotice />}
      <OnboardingGate active={signedIn}>
        {canSwitch && (
          <SectionSwitch
            value={section}
            voice={voice.status !== null}
            onChange={(next) => {
              setChosen({ userId: user.id, section: next });
            }}
          />
        )}
        {canSwitch && section === 'send' && (
          <Suspense fallback={<SendLoading />}>
            <SendSection slot={sendSlot} handoff={voice.handoff} />
          </Suspense>
        )}
        {canSwitch && section === 'swap' && (
          <Suspense fallback={<SendLoading />}>
            <SwapSection slot={swapSlot} handoff={voice.handoff} />
          </Suspense>
        )}
        {canSwitch && section === 'voice' && <VoiceSectionEntry voice={voice} />}
        {canSwitch && section === 'activity' && <ActivitySection />}
        {canSwitch && section === 'contacts' && <ContactsSection />}
        {(!canSwitch || section === 'home') && (
          <>
            <PortfolioCard />
            <SessionPanel {...props} />
            <SafetyChecklist />
            {signedIn && <ConnectedAppsCard />}
          </>
        )}
      </OnboardingGate>
    </VoiceStatusProvider>
  );
}
