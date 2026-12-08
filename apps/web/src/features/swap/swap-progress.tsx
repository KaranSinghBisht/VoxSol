'use client';

import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import { TOKENS } from '@voxsol/intents/tokens';
import { useLocale, useTranslations } from 'next-intl';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import type { SwapController } from './swap-controller';
import { SwapSheet } from './swap-sheet';
import type { SwapState } from './swap-state';
import { swapWordsOf } from './swap-words';

interface SwapProgressProps {
  readonly state: SwapState;
  readonly controller: SwapController;
  readonly onApprove: () => void;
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
  const words = swapWordsOf(state.refusal);
  let text: string;
  if (words.namespace === 'Swap') text = swap(words.key as never, (words.values ?? {}) as never);
  else if (words.namespace === 'CheckRefusal') text = check(words.key as never);
  else text = signing(words.key as never);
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

/** A signed swap: still confirming, or how this browser's own RPC decided it. */
function AfterSignature({
  state,
  controller,
}: {
  readonly state: AfterState;
  readonly controller: SwapController;
}) {
  const t = useTranslations('Swap');
  if (state.phase === 'confirming') {
    return (
      <div className="flex flex-col gap-2" role="status">
        <p>{t(state.slow ? 'slow' : CONFIRM_KEYS[state.view])}</p>
        {state.slow && <Button label={t('checkAgain')} onClick={controller.checkAgain} />}
      </div>
    );
  }
  if (state.phase === 'swapped') {
    return (
      <div className="flex flex-col gap-2">
        <p role="status">{t('swapped')}</p>
        <Button label={t('another')} onClick={controller.reset} />
      </div>
    );
  }
  if (state.phase === 'failed') {
    return (
      <div className="flex flex-col gap-2">
        <p role="alert">{t(`failed.${state.failure}`)}</p>
        <Button label={t('startOver')} onClick={controller.reset} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <p role="alert">{t('unconfirmed')}</p>
      <Button label={t('checkAgain')} onClick={controller.checkAgain} />
      {state.target.pendingOnServer && (
        <Button label={t('cancelWaiting')} onClick={controller.cancel} />
      )}
      <Button label={t('done')} onClick={controller.reset} />
    </div>
  );
}

/** Where a swap stands, from the sheet to its outcome, in fixed words. */
export function SwapProgress({ state, controller, onApprove }: SwapProgressProps) {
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
      return <AfterSignature state={state} controller={controller} />;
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
