'use client';

import { usePrivy } from '@privy-io/react-auth';
import type { Address } from '@solana/kit';
import type { UnknownReason } from '@voxsol/intents';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';
import { useBrowserChain } from '@/features/chain/chain-provider';
import type { SendSlot } from '@/features/send/send-slot';
import { useSigner, type Signer } from '@/features/signing/use-signer';
import type { CommandHandoff } from '@/features/voice/command-handoff';
import { CARD, SECONDARY_BUTTON } from '@/ui/styles';
import type { SwapChoice } from './approval';
import { MAX_COMMAND_LENGTH, readSwapCommand } from './swap-command';
import type { SwapController } from './swap-controller';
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
        className="min-h-11 rounded-md border border-border bg-background px-3"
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
  // A command fills the form anew each time: the key remounts it with the choice.
  const [filled, setFilled] = useState<{ choice: SwapChoice; n: number } | null>(null);
  // The heard words, read once (peek is pure) and cleared only after this
  // section has mounted, so a discarded render loses nothing.
  const [initialText] = useState(() => handoff.peek(userId, 'swap') ?? '');
  useEffect(() => {
    handoff.clear(userId, 'swap');
  }, [handoff, userId]);
  return (
    <>
      {signer.status === 'no-mfa' && <p role="note">{t('mfa_not_enrolled')}</p>}
      <SwapProgress
        state={state}
        controller={controller}
        onApprove={() => {
          controller.approve(signer.signCheckedTransaction);
        }}
      />
      {canStart(state) && (
        <>
          <SwapForm
            key={filled?.n ?? 0}
            filled={filled?.choice ?? null}
            onSwap={(choice) => {
              controller.start(choice, language);
            }}
          />
          <CommandBox
            initialText={initialText}
            onRead={(choice) => {
              setFilled({ choice, n: (filled?.n ?? 0) + 1 });
            }}
          />
        </>
      )}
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
      <h2 id={titleId} className="text-lg font-semibold">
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
