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
import type { CommandHandoff } from '@/features/voice/command-handoff';
import { CARD } from '@/ui/styles';
import type { SendChoice } from './approval';
import { CommandBox } from './command-box';
import { SendForm, type SendDraft } from './send-form';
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
  readonly handoff: CommandHandoff;
  readonly ask: SendAsk | null;
  readonly armed: RefObject<boolean>;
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

/** A typed command's choice, as Swap's box keeps it. A new ask replaces it. */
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
  useEffect(() => {
    handoff.clear(userId, 'send');
  }, [handoff, userId]);
  return { typed, setTyped, initialText };
}

function draftOf(choice: SendChoice): SendDraft {
  return {
    contact: choice.contact,
    token: choice.token,
    value: choice.amount.value,
    unit: choice.amount.unit,
  };
}

function SendStart({ userId, wallet, controller, handoff, ask, armed }: SendStartProps) {
  const t = useTranslations('Send');
  const language = useLocale();
  const [currency] = useCurrency();
  const { view, reload } = useAddressBook(userId, wallet);
  const { typed, setTyped, initialText } = useTypedFill(ask?.generation ?? 0, handoff, userId);
  if (view.state !== 'verified') return unreadyBook(view.state, t, reload);
  const { book } = view;
  if (book.status === 'unusable') return <p role="alert">{t('unusableBook')}</p>;
  const payable = book.entries.filter((entry) => entry.setAside === null);
  if (payable.length === 0) return <p>{t('noContacts')}</p>;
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
          startAsked(controller, book.change, language, ask, armed, choice);
        }}
        allowance={(draft) => (
          <AllowanceUnderSend userId={userId} wallet={wallet} ask={ask} draft={draft} />
        )}
      />
      <CommandBox
        contacts={payable}
        initialText={initialText}
        onRead={(choice) => {
          setTyped({ choice, n: (typed?.n ?? 0) + 1 });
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
}: {
  readonly userId: string;
  readonly wallet: Address;
  readonly ask: SendAsk | null;
  readonly draft: SendDraft;
}) {
  return (
    <AllowanceOffer
      userId={userId}
      wallet={wallet}
      requestId={sendRequestId(ask, draft)}
      pay={payOffer(draft)}
      trade={null}
    />
  );
}

/** The form's own button. The command box never carries a request id. */
function startAsked(
  controller: SendController,
  bookChange: number,
  language: Language,
  ask: SendAsk | null,
  armed: RefObject<boolean>,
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
  useReportSettlement(state.phase, serverErrorCode(state), armed, (settlement) => {
    ask?.onSettled(settlement);
  });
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
      />
      {canStart(state) && (
        <SendStart
          userId={userId}
          wallet={signer.wallet}
          controller={controller}
          handoff={handoff}
          ask={ask}
          armed={armed}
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
      <h2 id={titleId} className="text-xl font-bold">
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
