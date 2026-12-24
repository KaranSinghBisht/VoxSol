'use client';

import { usePrivy } from '@privy-io/react-auth';
import type { Address } from '@solana/kit';
import type { UnknownReason } from '@voxsol/intents';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { useSwapAsk, type SwapAsk } from '@/features/agent-requests/ask-fill';
import { serverErrorCode } from '@/features/agent-requests/plan-settlement';
import { useReportSettlement } from '@/features/agent-requests/use-report-settlement';
import { useBrowserChain } from '@/features/chain/chain-provider';
import type { SendSlot } from '@/features/send/send-slot';
import { useSigner, type Signer } from '@/features/signing/use-signer';
import type { CommandHandoff } from '@/features/voice/command-handoff';
import { AllowanceOffer } from '@/features/allowance/spend/offer-slot';
import { swapRequestId, tradeOffer } from '@/features/allowance/spend/offer-fill';
import type { OfferStatus } from '@/features/allowance/spend/offer-props';
import { mainButtonOf } from '@/features/send/send-form';
import { CARD, FIELD, SECONDARY_BUTTON } from '@/ui/styles';
import type { SwapChoice } from './approval';
import { MAX_COMMAND_LENGTH, readSwapCommand } from './swap-command';
import type { SwapController } from './swap-controller';
import type { SwapState } from './swap-state';
import { SwapForm } from './swap-form';
import { SwapProgress } from './swap-progress';
import { canStart } from './swap-steps';
import { useSwapController } from './use-swap-controller';

type Note =
  | { readonly kind: 'unknown'; readonly reason: UnknownReason }
  | { readonly kind: 'filled' | 'not_a_swap' | 'cleared' | 'token_amount_needed' };

const NOTE_KEYS = {
  filled: 'commandFilled',
  not_a_swap: 'commandNotSwap',
  cleared: 'commandCleared',
  token_amount_needed: 'commandTokenAmount',
} as const;

/** A typed command ("10 USDC ko SOL mein badlo"), read in this browser with no model, into the form. */
function CommandBox({
  onRead,
  initialText = '',
}: {
  readonly onRead: (choice: SwapChoice) => void;
  /** The text the box starts with (a heard command's words), taken once on mount. */
  readonly initialText?: string;
}) {
  const t = useTranslations('Swap');
  const reasons = useTranslations('UnknownReason');
  const id = useId();
  const [text, setText] = useState(initialText);
  const [note, setNote] = useState<Note | null>(null);
  const submit = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    const reading = readSwapCommand(text);
    if (reading.kind === 'swap') onRead(reading.choice);
    if (reading.kind === 'cancel') setText('');
    if (reading.kind === 'unknown') setNote(reading);
    else
      setNote({
        kind:
          reading.kind === 'swap' ? 'filled' : reading.kind === 'cancel' ? 'cleared' : reading.kind,
      });
  };
  const message =
    note === null ? null : note.kind === 'unknown' ? reasons(note.reason) : t(NOTE_KEYS[note.kind]);
  return (
    <form className="flex flex-col gap-2" onSubmit={submit}>
      <label htmlFor={id}>{t('commandLabel')}</label>
      <input
        id={id}
        className={FIELD}
        placeholder={t('commandHint')}
        maxLength={MAX_COMMAND_LENGTH}
        autoComplete="off"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
      {message !== null && <p role="status">{message}</p>}
      <button type="submit" className={`${SECONDARY_BUTTON} self-start`}>
        {t('commandRead')}
      </button>
    </form>
  );
}

type CommandFill = { readonly choice: SwapChoice; readonly n: number };

/** Words handed from Home: read once, on arrival, with this screen's own parser. */
interface Handed {
  readonly text: string;
  readonly start: boolean;
  readonly choice: SwapChoice | null;
}

function handedOf(handoff: CommandHandoff, userId: string | null): Handed {
  const text = handoff.peek(userId, 'swap') ?? '';
  const reading = text === '' ? null : readSwapCommand(text);
  return {
    text,
    start: handoff.starts(userId, 'swap'),
    choice: reading?.kind === 'swap' ? reading.choice : null,
  };
}

function useCommandFill(generation: number, handoff: CommandHandoff, userId: string | null) {
  // The handed words, read once (peek is pure) and cleared only after this
  // section has mounted, so a discarded render loses nothing. A swap they
  // name fills the form at once; anything else stays in the box.
  const [handed] = useState(() => handedOf(handoff, userId));
  // So does the swap last asked for, so one that was refused or cancelled can
  // be put right without choosing everything again.
  const [filled, setFilled] = useState<CommandFill | null>(() =>
    handed.choice === null ? null : { choice: handed.choice, n: 1 },
  );
  const show = (choice: SwapChoice) => {
    setFilled((now) => ({ choice, n: (now?.n ?? 0) + 1 }));
  };
  const forget = () => {
    setFilled(null);
  };
  // A new ask (a new generation) replaces a command fill. The first keystroke
  // creates a draft at the generation already showing, so it must not.
  const [seen, setSeen] = useState(generation);
  if (seen !== generation) {
    setSeen(generation);
    setFilled(null);
  }
  useEffect(() => {
    handoff.clear(userId, 'swap');
  }, [handoff, userId]);
  const initialText = handed.choice === null ? handed.text : '';
  return { filled, show, forget, initialText, handed };
}

/**
 * After a tap on "Swap from my main wallet" on Home, the check starts once,
 * as if the form's own button had been pressed; the passkey still approves.
 */
function useHandedStart(handed: Handed, ready: boolean, start: (choice: SwapChoice) => void): void {
  const done = useRef(false);
  useEffect(() => {
    if (done.current || !ready || !handed.start || handed.choice === null) return;
    done.current = true;
    start(handed.choice);
  });
}

/** Tells the ask what became of its swap. `gone` when it was answered or withdrawn elsewhere. */
function useAskOutcome(state: SwapState, ask: SwapAsk | null) {
  const armed = useRef(false);
  const gone = useReportSettlement(state.phase, serverErrorCode(state), armed, (settlement) => {
    ask?.onSettled(settlement);
  });
  return { armed, gone };
}

function SwapBody({
  signer,
  slot,
  handoff,
  userId,
}: {
  readonly signer: Signer & { readonly wallet: Address };
  readonly slot: SendSlot<SwapController>;
  readonly handoff: CommandHandoff;
  readonly userId: string | null;
}) {
  const t = useTranslations('SigningFailure');
  const language = useLocale() === 'hi' ? 'hi' : 'en';
  const chain = useBrowserChain();
  const { controller, state } = useSwapController({ wallet: signer.wallet, chain, slot });
  const ask = useSwapAsk();
  const { armed, gone } = useAskOutcome(state, ask);
  const fill = useCommandFill(ask?.generation ?? 0, handoff, userId);
  useHandedStart(fill.handed, canStart(state), (choice) => {
    startAsked(controller, language, ask, armed, choice);
  });
  return (
    <>
      {signer.status === 'no-mfa' && <p role="note">{t('mfa_not_enrolled')}</p>}
      <SwapProgress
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
        <SwapReady
          ask={ask}
          language={language}
          controller={controller}
          armed={armed}
          fill={gone ? { ...fill, filled: null } : fill}
          userId={userId}
          wallet={signer.wallet}
        />
      )}
    </>
  );
}

function AllowanceUnderSwap({
  userId,
  wallet,
  ask,
  choice,
  onStatus,
}: {
  readonly userId: string;
  readonly wallet: Address;
  readonly ask: SwapAsk | null;
  readonly choice: SwapChoice;
  readonly onStatus: (status: OfferStatus) => void;
}) {
  return (
    <AllowanceOffer
      userId={userId}
      wallet={wallet}
      requestId={swapRequestId(ask, choice)}
      pay={null}
      trade={tradeOffer(choice)}
      onStatus={onStatus}
      onClaim={ask?.onClaim}
    />
  );
}

interface SwapReadyProps {
  readonly ask: SwapAsk | null;
  readonly language: 'en' | 'hi';
  readonly controller: SwapController;
  readonly armed: RefObject<boolean>;
  readonly fill: ReturnType<typeof useCommandFill>;
  readonly userId: string | null;
  readonly wallet: Address;
}

function SwapReady({ ask, language, controller, armed, fill, userId, wallet }: SwapReadyProps) {
  const { filled, show, initialText } = fill;
  const [status, setStatus] = useState<OfferStatus>('looking');
  return (
    <>
      {ask !== null && ask.note !== null && <p>{ask.note}</p>}
      <SwapForm
        key={`${String(ask?.generation ?? 0)}-${String(filled?.n ?? 0)}`}
        filled={filled?.choice ?? ask?.filled ?? null}
        pinnedUnit={filled === null ? (ask?.pinnedUnit ?? null) : null}
        onEdit={ask?.onEdit}
        onSwap={(choice) => {
          show(choice);
          startAsked(controller, language, ask, armed, choice);
        }}
        main={userId === null ? 'lead' : mainButtonOf(status)}
        allowance={
          userId === null
            ? undefined
            : (choice) => (
                <AllowanceUnderSwap
                  userId={userId}
                  wallet={wallet}
                  ask={ask}
                  choice={choice}
                  onStatus={setStatus}
                />
              )
        }
      />
      <CommandBox
        initialText={initialText}
        onRead={(choice) => {
          show(choice);
          ask?.onEdit(choice);
        }}
      />
    </>
  );
}

/**
 * Swap: between SOL, USDC and USDT from the main wallet, quoted by
 * Jupiter Ultra through VoxSol's server, bounded and checked in this
 * browser on its own RPC, approved with the passkey, and followed on this
 * browser's own RPC. The controller lives in `slot`, above the section
 * switch, so a swap in progress survives leaving this section.
 */
export function SwapSection({
  slot,
  handoff,
}: {
  readonly slot: SendSlot<SwapController>;
  readonly handoff: CommandHandoff;
}) {
  const t = useTranslations('Swap');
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
        wallet !== null && (
          <SwapBody
            key={wallet}
            signer={{ ...signer, wallet }}
            slot={slot}
            handoff={handoff}
            userId={user?.id ?? null}
          />
        )
      )}
    </section>
  );
}

/** The form's own button, and words handed with "Swap from my main wallet". A typed command only fills the form. */
function startAsked(
  controller: SwapController,
  language: 'en' | 'hi',
  ask: SwapAsk | null,
  armed: RefObject<boolean>,
  choice: SwapChoice,
): void {
  const requestId = ask?.requestIdFor(choice);
  armed.current = requestId !== undefined;
  controller.start(choice, language, requestId);
}
