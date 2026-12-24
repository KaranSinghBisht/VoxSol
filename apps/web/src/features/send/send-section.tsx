'use client';

import { usePrivy } from '@privy-io/react-auth';
import type { Language } from '@voxsol/spoken-preview';
import type { Address } from '@solana/kit';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { RetryNotice } from '@/features/auth/retry-notice';
import { useBrowserChain } from '@/features/chain/chain-provider';
import { useAddressBook } from '@/features/contacts/use-address-book';
import { useCurrency } from '@/features/portfolio/use-currency';
import { useSigner, type Signer } from '@/features/signing/use-signer';
import { useReportSettlement } from '@/features/agent-requests/use-report-settlement';
import { useSendAsk, type SendAsk } from '@/features/agent-requests/ask-fill';
import { serverErrorCode } from '@/features/agent-requests/plan-settlement';
import { AllowanceOffer } from '@/features/allowance/spend/offer-slot';
import { payOffer, sendRequestId } from '@/features/allowance/spend/offer-fill';
import type { OfferStatus } from '@/features/allowance/spend/offer-props';
import type { CommandHandoff } from '@/features/voice/command-handoff';
import { CARD } from '@/ui/styles';
import type { SendChoice } from './approval';
import { CommandBox } from './command-box';
import { readCommand, type PayableContact } from './command';
import { mainButtonOf, SendForm, type SendDraft } from './send-form';
import { SendProgress } from './send-progress';
import type { SendController } from './send-controller';
import type { SendSlot } from './send-slot';
import { canStart } from './send-steps';
import { useSendController } from './use-send-controller';
import { WaitingOffer } from './waiting-offer';

interface SendStartProps {
  readonly userId: string;
  readonly wallet: Address;
  readonly controller: SendController;
  readonly ask: SendAsk | null;
  readonly armed: RefObject<boolean>;
  readonly fill: Fill;
}

/**
 * The form and the command box, over the contacts the book verified in this
 * browser lets the user pay, or why there are none. The book's change
 * number and the page's language go with each start.
 */
function unreadyBook(
  state: 'loading' | 'not_available' | 'failed',
  t: ReturnType<typeof useTranslations<'Send'>>,
  reload: () => void,
) {
  if (state === 'failed') {
    return (
      <RetryNotice
        message={t('contactsFailed')}
        retryingMessage={t('loading')}
        retrying={false}
        onRetry={reload}
      />
    );
  }
  return <p role="status">{t(state === 'loading' ? 'loading' : 'notAvailable')}</p>;
}

type TypedFill = { readonly choice: SendChoice; readonly n: number };

type Fill = ReturnType<typeof useTypedFill>;

/**
 * What the form shows when it opens: a typed or heard command's choice, or
 * the payment last asked for from it, so one that was refused or cancelled
 * can be put right without choosing everything again. A new ask replaces
 * it, and nothing is left of it once a payment has gone out.
 */
function useTypedFill(generation: number, handoff: CommandHandoff, userId: string) {
  const [typed, setTyped] = useState<TypedFill | null>(null);
  // The first keystroke creates a draft at the generation already showing, so it must not.
  const [seen, setSeen] = useState(generation);
  if (seen !== generation) {
    setSeen(generation);
    setTyped(null);
  }
  // The heard words, read once (peek is pure) and cleared only after this
  // form has mounted, so a discarded render loses nothing.
  const [initialText] = useState(() => handoff.peek(userId, 'send') ?? '');
  const [start] = useState(() => handoff.starts(userId, 'send'));
  useEffect(() => {
    handoff.clear(userId, 'send');
  }, [handoff, userId]);
  // Survives the form remounting, so handed words fill or start once.
  const handled = useRef(false);
  return {
    typed,
    initialText,
    start,
    /** True the first time it is asked, and never again. */
    firstTime: () => {
      if (handled.current) return false;
      handled.current = true;
      return true;
    },
    show: (choice: SendChoice) => {
      setTyped((now) => ({ choice, n: (now?.n ?? 0) + 1 }));
    },
    forget: () => {
      setTyped(null);
    },
  };
}

function draftOf(choice: SendChoice): SendDraft {
  return {
    contact: choice.contact,
    token: choice.token,
    value: choice.amount.value,
    unit: choice.amount.unit,
  };
}

function SendStart({ userId, wallet, controller, ask, armed, fill }: SendStartProps) {
  const t = useTranslations('Send');
  const { view, reload } = useAddressBook(userId, wallet);
  if (view.state !== 'verified') return unreadyBook(view.state, t, reload);
  const { book } = view;
  if (book.status === 'unusable') return <p role="alert">{t('unusableBook')}</p>;
  const payable = book.entries.filter((entry) => entry.setAside === null);
  if (payable.length === 0) return <p>{t('noContacts')}</p>;
  return (
    <SendReady
      userId={userId}
      wallet={wallet}
      controller={controller}
      ask={ask}
      armed={armed}
      payable={payable}
      bookChange={book.change}
      fill={fill}
    />
  );
}

interface SendReadyProps {
  readonly userId: string;
  readonly wallet: Address;
  readonly controller: SendController;
  readonly ask: SendAsk | null;
  readonly armed: RefObject<boolean>;
  readonly payable: readonly PayableContact[];
  readonly bookChange: number;
  readonly fill: Fill;
}

/**
 * Words handed from Home are read into the form on arrival, against this
 * browser's verified book. After a tap on "Pay from my main wallet" the
 * check starts at once; the passkey still approves. Words that are not a
 * payment stay in the box, to be read and explained there.
 */
function useHandedWords(props: SendReadyProps): string {
  const { fill, payable } = props;
  const [reading] = useState(() =>
    fill.initialText === '' ? null : readCommand(fill.initialText, payable),
  );
  const language = useLocale();
  useEffect(() => {
    if (reading?.kind !== 'send' || !fill.firstTime()) return;
    fill.show(reading.choice);
    props.ask?.onEdit(draftOf(reading.choice));
    if (fill.start) startAsked(props, language, reading.choice);
  });
  return reading?.kind === 'send' ? '' : fill.initialText;
}

function SendReady(props: SendReadyProps) {
  const { userId, wallet, ask, payable, fill } = props;
  const language = useLocale();
  const [currency] = useCurrency();
  const [status, setStatus] = useState<OfferStatus>('looking');
  const boxText = useHandedWords(props);
  const { typed } = fill;
  return (
    <>
      {ask !== null && ask.note !== null && <p>{ask.note}</p>}
      <SendForm
        key={`${String(ask?.generation ?? 0)}-${String(typed?.n ?? 0)}`}
        contacts={payable}
        currency={currency}
        filled={typed?.choice ?? ask?.filled ?? null}
        pinnedUnit={typed === null ? (ask?.pinnedUnit ?? null) : typed.choice.amount.unit}
        onEdit={ask?.onEdit}
        onMissingContact={ask?.onMissingContact}
        onSend={(choice) => {
          fill.show(choice);
          startAsked(props, language, choice);
        }}
        main={mainButtonOf(status)}
        allowance={(draft) => (
          <AllowanceUnderSend
            userId={userId}
            wallet={wallet}
            ask={ask}
            draft={draft}
            onStatus={setStatus}
          />
        )}
      />
      <CommandBox
        contacts={payable}
        initialText={boxText}
        onRead={(choice) => {
          fill.show(choice);
          ask?.onEdit(draftOf(choice));
        }}
      />
    </>
  );
}

function AllowanceUnderSend({
  userId,
  wallet,
  ask,
  draft,
  onStatus,
}: {
  readonly userId: string;
  readonly wallet: Address;
  readonly ask: SendAsk | null;
  readonly draft: SendDraft;
  readonly onStatus: (status: OfferStatus) => void;
}) {
  return (
    <AllowanceOffer
      userId={userId}
      wallet={wallet}
      requestId={sendRequestId(ask, draft)}
      pay={payOffer(draft)}
      trade={null}
      onStatus={onStatus}
      onClaim={ask?.onClaim}
    />
  );
}

/** The form's own button, and words handed with "Pay from my main wallet". The command box never carries a request id. */
function startAsked(
  { controller, bookChange, ask, armed }: SendReadyProps,
  language: Language,
  choice: SendChoice,
): void {
  const requestId = ask?.requestIdFor(choice);
  armed.current = requestId !== undefined;
  controller.start(choice, {
    bookChange,
    language,
    ...(requestId === undefined ? {} : { requestId }),
  });
}

interface SendBodyProps {
  readonly userId: string;
  readonly signer: Signer & { readonly wallet: Address };
  readonly slot: SendSlot<SendController>;
  readonly handoff: CommandHandoff;
}

/** The send in progress, kept in the slot across sections, and the form while a send can start. */
function SendBody({ userId, signer, slot, handoff }: SendBodyProps) {
  const t = useTranslations('SigningFailure');
  const chain = useBrowserChain();
  const { controller, state } = useSendController({ wallet: signer.wallet, chain, slot });
  const ask = useSendAsk();
  const armed = useRef(false);
  const askGone = useReportSettlement(state.phase, serverErrorCode(state), armed, (settlement) => {
    ask?.onSettled(settlement);
  });
  const fill = useTypedFill(ask?.generation ?? 0, handoff, userId);
  return (
    <>
      {signer.status === 'no-mfa' && <p role="note">{t('mfa_not_enrolled')}</p>}
      {state.phase === 'waiting' && (
        <WaitingOffer
          userId={userId}
          wallet={signer.wallet}
          waiting={state.waiting}
          controller={controller}
        />
      )}
      <SendProgress
        state={state}
        controller={controller}
        onApprove={() => {
          controller.approve(signer.signCheckedTransaction);
        }}
        onReset={() => {
          fill.forget();
          controller.reset();
        }}
      />
      {canStart(state) && (
        <SendStart
          userId={userId}
          wallet={signer.wallet}
          controller={controller}
          ask={ask}
          armed={armed}
          fill={askGone ? { ...fill, typed: null } : fill}
        />
      )}
    </>
  );
}

/**
 * Send: to a contact from the address book verified in this browser, in
 * SOL, USDC or USDT, planned by the server, checked and previewed here,
 * approved with the passkey, followed on this browser's own RPC. The
 * controller lives in `slot`, which the signed-in view holds above the
 * section switch, so a send in progress survives leaving this section.
 * Says plainly when sending isn't available yet and on a browser that
 * can't verify signatures.
 */
export function SendSection({
  slot,
  handoff,
}: {
  readonly slot: SendSlot<SendController>;
  readonly handoff: CommandHandoff;
}) {
  const t = useTranslations('Send');
  const titleId = useId();
  const { user } = usePrivy();
  const signer = useSigner();
  const wallet = signer.wallet;
  return (
    <section aria-labelledby={titleId} className={CARD}>
      <h2 id={titleId} className="wide text-xl leading-snug">
        {t('title')}
      </h2>
      <p className="text-muted-foreground">{t('intro')}</p>
      {signer.status === 'unsupported' ? (
        <p role="alert">{t('cannotVerify')}</p>
      ) : (
        user !== null &&
        wallet !== null && (
          <SendBody
            key={wallet}
            userId={user.id}
            signer={{ ...signer, wallet }}
            slot={slot}
            handoff={handoff}
          />
        )
      )}
    </section>
  );
}
