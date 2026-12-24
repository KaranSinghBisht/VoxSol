'use client';

import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import { TOKENS } from '@voxsol/intents/tokens';
import { formatTokenAmount } from '@voxsol/spoken-preview';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { betaCapText } from '@/features/approval/cap-text';
import { formatMoney } from '@/features/portfolio/currencies';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import type { SwapController } from './swap-controller';
import { SwapSheet } from './swap-sheet';
import type { PreparedSwap, SwapState } from './swap-state';
import { swapWordsOf } from './swap-words';

interface SwapProgressProps {
  readonly state: SwapState;
  readonly controller: SwapController;
  readonly onApprove: () => void;
  /** Back to an empty form, once a swap has gone or may have. One that failed goes back into it. */
  readonly onReset: () => void;
}

const CONFIRM_KEYS = {
  sending: 'submitting',
  submitted: 'confirming',
  unknown: 'confirmingUnknown',
  server_final: 'confirmingServerFinal',
} as const;

const SIDE_BUTTON = `${SECONDARY_BUTTON} self-start`;

function Button({ label, onClick }: { readonly label: string; readonly onClick: () => void }) {
  return (
    <button type="button" className={SIDE_BUTTON} onClick={onClick}>
      {label}
    </button>
  );
}

function Refused({ state }: { readonly state: Extract<SwapState, { phase: 'refused' }> }) {
  const swap = useTranslations('Swap');
  const check = useTranslations('CheckRefusal');
  const signing = useTranslations('SigningFailure');
  const limits = useTranslations('Limits');
  const locale = useLocale();
  const words = swapWordsOf(state.refusal);
  let text: string;
  if (words.namespace === 'Swap') text = swap(words.key as never, (words.values ?? {}) as never);
  else if (words.namespace === 'CheckRefusal') text = check(words.key as never);
  else if (words.namespace === 'SigningFailure') text = signing(words.key as never);
  else {
    const value = formatMoney(words.value, 'INR', locale);
    text = limits(words.key, { cap: betaCapText(locale), value });
  }
  return <p role="alert">{text}</p>;
}

interface WaitingProps {
  readonly state: Extract<SwapState, { phase: 'waiting' }>;
  readonly controller: SwapController;
}

/** A swap left waiting before a reload or in another tab: Review only if planned here. */
function Waiting({ state, controller }: WaitingProps) {
  const t = useTranslations('Swap');
  const language = useLocale() === 'hi' ? 'hi' : 'en';
  const { waiting } = state;
  const amount = baseUnitsToDecimal(waiting.amount, TOKENS[waiting.from].decimals);
  const values = { amount, from: waiting.from, to: waiting.to };
  return (
    <div className="flex flex-col gap-2">
      <p>{t(waiting.plannedHere ? 'waiting' : 'waitingElsewhere', values)}</p>
      <div className="flex flex-wrap gap-3">
        {waiting.plannedHere && (
          <button
            type="button"
            className={PRIMARY_BUTTON}
            onClick={() => {
              controller.review(language);
            }}
          >
            {t('reviewWaiting')}
          </button>
        )}
        <button type="button" className={SECONDARY_BUTTON} onClick={controller.cancel}>
          {t('cancelWaiting')}
        </button>
      </div>
    </div>
  );
}

type AfterState = Extract<
  SwapState,
  { phase: 'confirming' | 'swapped' | 'failed' | 'unconfirmed' }
>;

/**
 * A signed swap: which one, how it stands, and what can be done about it.
 * The words come from the approval this browser built. One picked up after
 * a reload has no approval any more, so only how it stands is said.
 */
function Standing(props: {
  readonly swap: PreparedSwap | null;
  readonly role: 'status' | 'alert';
  readonly text: string;
  readonly children?: ReactNode;
}) {
  const t = useTranslations('Swap');
  const { swap, role, text, children } = props;
  return (
    <div className="flex flex-col gap-2">
      <p role={role}>
        {swap !== null && (
          <strong className="block text-lg">
            {t('what', {
              amount: formatTokenAmount({
                mint: TOKENS[swap.choice.from].mint,
                baseUnits: swap.approval.input.maxAmount,
              }),
              to: swap.choice.to,
            })}
          </strong>
        )}{' '}
        {text}
      </p>
      {children}
    </div>
  );
}

/** A signed swap: still confirming, or how this browser's own RPC decided it. */
function AfterSignature({
  state,
  controller,
  onReset,
}: {
  readonly state: AfterState;
  readonly controller: SwapController;
  readonly onReset: () => void;
}) {
  const t = useTranslations('Swap');
  const { swap, pendingOnServer } = state.target;
  const again = <Button label={t('checkAgain')} onClick={controller.checkAgain} />;
  switch (state.phase) {
    case 'confirming':
      return (
        <Standing
          swap={swap}
          role="status"
          text={t(state.slow ? 'slow' : CONFIRM_KEYS[state.view])}
        >
          {state.slow && again}
        </Standing>
      );
    case 'swapped':
      return (
        <Standing swap={swap} role="status" text={t('swapped')}>
          <Button label={t('another')} onClick={onReset} />
        </Standing>
      );
    case 'failed':
      return (
        <Standing swap={swap} role="alert" text={t(`failed.${state.failure}`)}>
          <Button label={t('startOver')} onClick={controller.reset} />
        </Standing>
      );
    case 'unconfirmed':
      return (
        <Standing swap={swap} role="alert" text={t('unconfirmed')}>
          {again}
          {pendingOnServer && <Button label={t('cancelWaiting')} onClick={controller.cancel} />}
          <Button label={t('done')} onClick={onReset} />
        </Standing>
      );
  }
}

/** Where a swap stands, from the sheet to its outcome, in fixed words. */
export function SwapProgress({ state, controller, onApprove, onReset }: SwapProgressProps) {
  const t = useTranslations('Swap');
  switch (state.phase) {
    case 'planning':
    case 'checking':
      return <p role="status">{t(state.phase)}</p>;
    case 'ready':
    case 'refreshing':
    case 'signing':
      return <SwapSheet state={state} onApprove={onApprove} onCancel={controller.cancel} />;
    case 'waiting':
      return <Waiting state={state} controller={controller} />;
    case 'confirming':
    case 'swapped':
    case 'failed':
    case 'unconfirmed':
      return <AfterSignature state={state} controller={controller} onReset={onReset} />;
    case 'refused':
      return <Refused state={state} />;
    case 'cancelled':
      return <p role="status">{t('cancelled')}</p>;
    case 'not_available':
      return <p role="status">{t('notAvailable')}</p>;
    case 'idle':
      return null;
  }
}
