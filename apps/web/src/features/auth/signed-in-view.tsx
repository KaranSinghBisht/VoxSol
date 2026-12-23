'use client';

import { usePrivy } from '@privy-io/react-auth';
import { useTranslations } from 'next-intl';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { DeletionBanner } from '@/features/account-deletion/deletion-banner';
import { SafetyChecklist } from '@/features/account-safety/safety-checklist';
import { InboxCard } from '@/features/agent-requests/inbox-card';
import { AgentInboxProvider } from '@/features/agent-requests/inbox-provider';
import { AskCard } from '@/features/ask/ask-card';
import { ActivitySection } from '@/features/activity/activity-section';
import { ContactsSection } from '@/features/contacts/contacts-section';
import { ConnectedAppsCard } from '@/features/mcp/apps/connected-apps-card';
import { OnboardingGate } from '@/features/onboarding/onboarding-gate';
import { allowanceShown } from '@/features/allowance/enabled';
import { scanOnPortfolio } from '@/features/allowance/exit/when-ready';
import { PortfolioCard } from '@/features/portfolio/portfolio-card';
import { QuickActions } from '@/features/portfolio/quick-actions';
import { PortfolioElsewhere } from '@/features/portfolio/shared-portfolio';
import { SetupCard } from '@/features/allowance/setup/entry';
import {
  portfolioSnapshot,
  subscribePortfolio,
  type PortfolioSnapshot,
} from '@/features/portfolio/loaded-holdings';
import type { SendController } from '@/features/send/send-controller';
import { createSendSlot, type SendSlot } from '@/features/send/send-slot';
import { SignatureSupportNotice } from '@/features/signing/signature-support-notice';
import type { SwapController } from '@/features/swap/swap-controller';
import { useVoiceEntry, VoiceSectionEntry, type VoiceEntry } from '@/features/voice/voice-entry';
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

/** The way out of an allowance, loaded after the portfolio has settled. */
const ExitSection = lazy(() =>
  import('@/features/allowance/exit/exit-section').then(
    (module) => ({ default: module.ExitSection }),
    () => ({ default: SendUnreachable }),
  ),
);

/**
 * Scan once the portfolio card has published. This effect is in the main
 * bundle, after the home cards in the tree, so it runs after that card's
 * first publish. Signed out, this component is not mounted.
 */
interface ReadyStore {
  get(): boolean;
  set(next: boolean): void;
  subscribe(listener: () => void): () => void;
}

function readyStore(): ReadyStore {
  let ready = false;
  const listeners = new Set<() => void>();
  const get = (): boolean => ready;
  const set = (next: boolean): void => {
    if (ready === next) return;
    ready = next;
    for (const listener of listeners) listener();
  };
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  return { get, set, subscribe };
}

function serverNotReady(): boolean {
  return false;
}

function useExitReady(): boolean {
  const store = useMemo(() => readyStore(), []);
  const subscribe = useCallback((listener: () => void) => store.subscribe(listener), [store]);
  const get = useCallback(() => store.get(), [store]);
  useEffect(() => {
    const update = (event: PortfolioSnapshot | null) => {
      store.set(scanOnPortfolio(portfolioSnapshot(), event));
    };
    update(null);
    return subscribePortfolio(() => {
      update(portfolioSnapshot());
    });
  }, [store]);
  return useSyncExternalStore(subscribe, get, serverNotReady);
}

function ExitMount({ userId, wallet }: { readonly userId: string; readonly wallet: string }) {
  const ready = useExitReady();
  if (!ready) return null;
  return (
    <Suspense fallback={null}>
      <ExitSection userId={userId} wallet={wallet} />
    </Suspense>
  );
}

/** The balances, where Home isn't there to load them, then the way out of an allowance, which reads them. */
function UnderEverySection({
  section,
  userId,
  wallet,
}: {
  readonly section: Section;
  readonly userId: string;
  readonly wallet: string;
}) {
  return (
    <>
      {section !== 'home' && <PortfolioElsewhere key={section} userId={userId} address={wallet} />}
      {allowanceShown() && (
        <ExitMount key={`${userId}:${wallet}`} userId={userId} wallet={wallet} />
      )}
    </>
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
 * question, the wallet with sign-out, the safety checklist), sending (loaded
 * when first opened), swapping (likewise), activity and the address book,
 * once the wallet exists. The send and swap controllers are kept here, above
 * the switch, one per wallet, so a send or swap in progress goes on while
 * another section shows. A refused session always shows the home cards, where
 * the session panel offers "Sign in again". The home cards keep their place
 * in the tree across sign-in and sign-out, so the session panel isn't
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
        userId={signedIn ? user.id : ''}
        wallet={wallet}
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
  readonly session: SessionPanelProps;
  readonly onSection: (section: Section) => void;
}

/** Signed in: the sections in a sidebar on a wide screen, beside what the chosen one shows. */
const SHELL =
  'flex flex-col gap-8 lg:grid lg:grid-cols-[12rem_minmax(0,1fr)] lg:items-start lg:gap-12';

/** The section switch and the screen it currently shows. */
function AccountScreens(props: AccountScreensProps) {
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
          <div className="flex min-w-0 flex-col gap-8">
            <SectionScreen {...props} />
            {props.canSwitch && props.wallet !== null && (
              <UnderEverySection
                section={props.section}
                userId={props.userId}
                wallet={props.wallet}
              />
            )}
          </div>
        </div>
      </OnboardingGate>
    </VoiceStatusProvider>
  );
}

/** The section the switch has chosen, or the home cards. */
function SectionScreen(props: AccountScreensProps) {
  return (
    <>
      {props.canSwitch && props.section === 'send' && (
        <Suspense fallback={<SendLoading />}>
          <SendSection slot={props.sendSlot} handoff={props.voice.handoff} />
        </Suspense>
      )}
      {props.canSwitch && props.section === 'swap' && (
        <Suspense fallback={<SendLoading />}>
          <SwapSection slot={props.swapSlot} handoff={props.voice.handoff} />
        </Suspense>
      )}
      {props.canSwitch && props.section === 'voice' && (
        <VoiceSectionEntry voice={props.voice} userId={props.userId} wallet={props.wallet} />
      )}
      {props.canSwitch && props.section === 'activity' && <ActivitySection />}
      {props.canSwitch && props.section === 'contacts' && <ContactsSection />}
      {(!props.canSwitch || props.section === 'home') && (
        <HomeCards
          session={props.session}
          signedIn={props.signedIn}
          ask={homeAsk(props)}
          wallet={props.wallet}
          openSend={props.voice.openSend}
          openSwap={props.voice.openSwap}
        />
      )}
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

/** Two columns on a wide screen, signed in only: signed out, "Sign in" keeps the full width. */
const HOME_GRID =
  'flex flex-col gap-8 lg:grid lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:items-start';

function HomeCards({
  session,
  signedIn,
  ask,
  wallet,
  openSend,
  openSwap,
}: {
  readonly session: SessionPanelProps;
  readonly signedIn: boolean;
  readonly ask: {
    readonly userId: string;
    readonly wallet: string;
    readonly handoff: VoiceEntry['handoff'];
    readonly openSend: VoiceEntry['openSend'];
    readonly openSwap: VoiceEntry['openSwap'];
  } | null;
  readonly wallet: string | null;
  readonly openSend: VoiceEntry['openSend'];
  readonly openSwap: VoiceEntry['openSwap'];
}) {
  // A phone shows these in one column, in this order. A wide screen puts
  // the money and what to do with it on the left, the wallet's other
  // business on the right; each column keeps the same order.
  return (
    <div className={signedIn ? HOME_GRID : 'flex flex-col gap-8'}>
      <div className="flex min-w-0 flex-col gap-8 empty:hidden">
        <PortfolioCard actions={<QuickActions openSend={openSend} openSwap={openSwap} />} />
        <InboxCard wallet={wallet} openSend={openSend} openSwap={openSwap} />
        {ask !== null && (
          <AskCard
            userId={ask.userId}
            wallet={ask.wallet}
            handoff={ask.handoff}
            openSend={ask.openSend}
            openSwap={ask.openSwap}
          />
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-8">
        {allowanceShown() && ask !== null && <SetupCard userId={ask.userId} wallet={ask.wallet} />}
        <SessionPanel {...session} />
        <SafetyChecklist />
        {signedIn && <ConnectedAppsCard />}
      </div>
    </div>
  );
}
