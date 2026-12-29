'use client';

import { usePrivy } from '@privy-io/react-auth';
import { useEffect, useMemo, useState } from 'react';
import { DeletionBanner } from '@/features/account-deletion/deletion-banner';
import { SafetyChecklist } from '@/features/account-safety/safety-checklist';
import { InboxCard } from '@/features/agent-requests/inbox-card';
import { AgentInboxProvider } from '@/features/agent-requests/inbox-provider';
import { AskCard } from '@/features/ask/ask-card';
import { createActivityMemory, type ActivityMemory } from '@/features/activity/activity-list';
import { ActivitySection } from '@/features/activity/activity-section';
import { ContactsSection } from '@/features/contacts/contacts-section';
import { ConnectedAppsCard } from '@/features/mcp/apps/connected-apps-card';
import { OnboardingGate } from '@/features/onboarding/onboarding-gate';
import { allowanceShown } from '@/features/allowance/enabled';
import { PortfolioCard } from '@/features/portfolio/portfolio-card';
import { QuickActions } from '@/features/portfolio/quick-actions';
import { PortfolioElsewhere } from '@/features/portfolio/shared-portfolio';
import { SetupCard } from '@/features/allowance/setup/entry';
import type { SendController } from '@/features/send/send-controller';
import { createSendSlot, type SendSlot } from '@/features/send/send-slot';
import { SignatureSupportNotice } from '@/features/signing/signature-support-notice';
import type { SwapController } from '@/features/swap/swap-controller';
import { useVoiceEntry, VoiceSectionEntry, type VoiceEntry } from '@/features/voice/voice-entry';
import { VoiceStatusProvider } from '@/features/voice/voice-status';
import { findEmbeddedSolanaWallet } from './embedded-wallet';
import { ExitSection, SendSection, SwapSection, useSectionsAhead } from './later-sections';
import { SectionSwitch, type Section } from './section-switch';
import { SessionPanel, type SessionPanelProps } from './session-panel';
import { useSessionReports } from './session-reports';

/**
 * The balances, where Home isn't there to load them, then the allowance's
 * card, which reads them: under Ask on Home, under everything elsewhere. It
 * is mounted once, so a Stop in progress goes on from section to section.
 */
function UnderEverySection({
  section,
  userId,
  wallet,
  voiceOn,
}: {
  readonly section: Section;
  readonly userId: string;
  readonly wallet: string;
  readonly voiceOn: boolean;
}) {
  useSectionsAhead(voiceOn);
  return (
    <div className="flex min-w-0 flex-col gap-8 empty:hidden lg:col-start-1">
      {section !== 'home' && <PortfolioElsewhere key={section} userId={userId} address={wallet} />}
      {allowanceShown() && (
        <ExitSection key={`${userId}:${wallet}`} userId={userId} wallet={wallet} />
      )}
    </div>
  );
}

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
 * required; otherwise a switch between the home cards (balances, a typed
 * question, the wallet with sign-out, the safety checklist), sending and
 * swapping (later-sections.tsx loads both), activity and the address book,
 * once the wallet exists. The send and swap controllers are kept here, above
 * the switch, one per wallet, so a send or swap in progress goes on while
 * another section shows. A refused session always shows the home cards, where
 * the session panel offers "Sign in again". Home's two parts keep their
 * places in the tree across sign-in and sign-out, so the session panel isn't
 * remounted (it returns focus to "Sign in"). Claude's asks are held above
 * the switch, so a review in progress stays while another section shows.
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
  const userId = signedIn ? user.id : '';
  const activity = useMemo(() => createActivityMemory(userId), [userId]);
  // Shown only when the server says voice is on (features/voice/README.md).
  // The hand-off carries the heard words to Send or Swap, and the status
  // decides whether an approval sheet speaks in the AI voice or the browser's.
  // Ask uses that same hand-off, including while voice is switched off.
  const voice = useVoiceEntry(canSwitch ? user.id : null, setChosen);
  const section = voice.shown(signedIn && chosen?.userId === user.id ? chosen.section : 'home');
  return (
    <AgentInboxProvider userId={signedIn ? user.id : null}>
      <AccountScreens
        signedIn={signedIn}
        canSwitch={canSwitch}
        section={section}
        userId={userId}
        wallet={wallet}
        activity={activity}
        voice={voice}
        sendSlot={sendSlot}
        swapSlot={swapSlot}
        session={props}
        onSection={(next) => {
          if (user !== null) setChosen({ userId: user.id, section: next });
        }}
      />
    </AgentInboxProvider>
  );
}

interface AccountScreensProps {
  readonly signedIn: boolean;
  readonly canSwitch: boolean;
  readonly section: Section;
  readonly userId: string;
  readonly wallet: string | null;
  readonly voice: VoiceEntry;
  readonly sendSlot: SendSlot<SendController>;
  readonly swapSlot: SendSlot<SwapController>;
  readonly activity: ActivityMemory;
  readonly session: SessionPanelProps;
  readonly onSection: (section: Section) => void;
}

/** Signed in: the sections in a row under the header on a wide screen, then what the chosen one shows. */
const SHELL = 'flex flex-col first:-mt-8';
const SECTION_COLUMN = 'flex min-w-0 flex-col gap-8 pt-8 lg:pt-14';

/**
 * Home on a wide screen, signed in only: the money from edge to edge, then
 * what to do with it on the left and the wallet's other business on the
 * right. A phone shows the same in one column, in the order it is written.
 */
const HOME_GRID =
  'flex min-w-0 flex-col gap-10 lg:grid lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:grid-rows-[auto_auto_1fr] lg:items-start lg:gap-x-16 lg:gap-y-14';

/** The section switch and the screen it currently shows. */
function AccountScreens(props: AccountScreensProps) {
  const home = !props.canSwitch || props.section === 'home';
  return (
    <VoiceStatusProvider status={props.voice.status}>
      {props.signedIn && <DeletionBanner userId={props.userId} />}
      {props.signedIn && <SignatureSupportNotice />}
      <OnboardingGate active={props.signedIn}>
        {/* The wrappers stay put across sign-in and sign-out, so nothing below remounts. */}
        <div className={props.canSwitch ? SHELL : 'flex flex-col gap-8'}>
          {props.canSwitch && (
            <SectionSwitch
              value={props.section}
              voice={props.voice.status !== null}
              onChange={props.onSection}
            />
          )}
          <div className={homeOrSection(home, props)}>
            {home ? <HomeMoney {...props} /> : <SectionScreen {...props} />}
            {props.canSwitch && props.wallet !== null && (
              <UnderEverySection
                section={props.section}
                userId={props.userId}
                wallet={props.wallet}
                voiceOn={props.voice.status !== null}
              />
            )}
            {home && <HomeWallet {...props} />}
          </div>
        </div>
      </OnboardingGate>
    </VoiceStatusProvider>
  );
}

/** Home's grid, another section's column, or, signed out, "Sign in" at its full width. */
function homeOrSection(home: boolean, props: AccountScreensProps): string {
  if (!home) return SECTION_COLUMN;
  return props.signedIn ? HOME_GRID : 'flex min-w-0 flex-col gap-8';
}

/** The section the switch has chosen, other than Home. */
function SectionScreen(props: AccountScreensProps) {
  return (
    <>
      {props.section === 'send' && (
        <SendSection slot={props.sendSlot} handoff={props.voice.handoff} />
      )}
      {props.section === 'swap' && (
        <SwapSection slot={props.swapSlot} handoff={props.voice.handoff} />
      )}
      {props.section === 'voice' && (
        <VoiceSectionEntry voice={props.voice} userId={props.userId} wallet={props.wallet} />
      )}
      {props.section === 'activity' && <ActivitySection memory={props.activity} />}
      {props.section === 'contacts' && <ContactsSection />}
    </>
  );
}

/** Ask only on the signed-in home, and only for the wallet this browser holds. */
function homeAsk(props: AccountScreensProps) {
  if (!props.canSwitch || props.section !== 'home' || props.wallet === null) return null;
  return {
    userId: props.userId,
    wallet: props.wallet,
    handoff: props.voice.handoff,
    openSend: props.voice.openSend,
    openSwap: props.voice.openSwap,
  };
}

/** Home's first part: the balances, what Claude asked for, and the question. Signed out, nothing. */
function HomeMoney(props: AccountScreensProps) {
  const ask = homeAsk(props);
  const { openSend, openSwap } = props.voice;
  return (
    <>
      <PortfolioCard actions={<QuickActions openSend={openSend} openSwap={openSwap} />} />
      <div className="flex min-w-0 flex-col gap-8 empty:hidden lg:col-start-1 lg:row-start-2">
        <InboxCard wallet={props.wallet} openSend={openSend} openSwap={openSwap} />
        {ask !== null && <AskCard {...ask} />}
      </div>
    </>
  );
}

/** Home's second part, after the allowance: setting one up, the wallet, and keeping it safe. */
function HomeWallet(props: AccountScreensProps) {
  const ask = homeAsk(props);
  return (
    <div className="flex min-w-0 flex-col gap-8 lg:col-start-2 lg:row-span-2 lg:row-start-2">
      {allowanceShown() && ask !== null && <SetupCard userId={ask.userId} wallet={ask.wallet} />}
      <SessionPanel {...props.session} />
      <SafetyChecklist />
      {props.signedIn && <ConnectedAppsCard />}
    </div>
  );
}
