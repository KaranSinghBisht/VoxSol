'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { SECONDARY_BUTTON } from '@/ui/styles';
import { outcomeKey } from './outcome-words';
import { RefusalText } from './refusal-text';
import { SendApproval } from './send-approval';
import type { SendController } from './send-controller';
import type { ConfirmView, SendState } from './send-state';

interface Action {
  readonly label: string;
  readonly run: () => void;
}

interface LineProps {
  readonly text: string;
  readonly actions?: readonly Action[];
}

/**
 * A line of status, and what the user can do about it. It takes the focus
 * when it appears, so after the sheet closes the keyboard and a screen
 * reader carry on from what happened.
 */
export function Line({ text, actions = [] }: LineProps) {
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    line.current?.focus();
  }, []);
  return (
    <div className="flex flex-col gap-2">
      <p role="status" ref={line} tabIndex={-1}>
        {text}
      </p>
      {actions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              className={SECONDARY_BUTTON}
              onClick={action.run}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** What "still confirming" says: what the server last said, never as the outcome. */
const CONFIRMING_KEYS: Readonly<
  Record<ConfirmView, 'submitting' | 'confirming' | 'confirmingUnknown' | 'confirmingServerFinal'>
> = {
  sending: 'submitting',
  submitted: 'confirming',
  unknown: 'confirmingUnknown',
  server_final: 'confirmingServerFinal',
};

interface SendProgressProps {
  readonly state: SendState;
  readonly controller: SendController;
  /** Approve, with the current signer: called straight from the tap. */
  readonly onApprove: () => void;
}

/** After a signature: still confirming, sent and final, failed, or couldn't confirm. */
function AfterSignature({
  state,
  controller,
}: {
  readonly state: Extract<SendState, { phase: 'confirming' | 'sent' | 'failed' | 'unconfirmed' }>;
  readonly controller: SendController;
}) {
  const t = useTranslations('Send');
  const checkAgain = { label: t('checkAgain'), run: controller.checkAgain };
  switch (state.phase) {
    case 'confirming':
      return state.slow ? (
        <Line text={t('slow')} actions={[checkAgain]} />
      ) : (
        <Line text={t(CONFIRMING_KEYS[state.view])} />
      );
    case 'sent':
      return (
        <Line
          text={t(outcomeKey(state))}
          actions={[{ label: t('another'), run: controller.reset }]}
        />
      );
    case 'failed':
      return (
        <Line
          text={t(outcomeKey(state))}
          actions={[{ label: t('startOver'), run: controller.reset }]}
        />
      );
    case 'unconfirmed': {
      // Cancel only fences a proposal the server still lists as pending: no Review here, ever.
      const cancel = { label: t('cancelWaiting'), run: controller.cancel };
      const done = { label: t('done'), run: controller.reset };
      const actions = state.target.pendingOnServer
        ? [checkAgain, cancel, done]
        : [checkAgain, done];
      return <Line text={t(outcomeKey(state))} actions={actions} />;
    }
  }
}

/**
 * Where a send stands, in plain words: preparing, checking, the approval
 * sheet, sending, still confirming, sent and final, failed (saying whether
 * anything left the wallet), couldn't confirm, and every refusal before
 * signing. After a signature, sent and failed come only from this
 * browser's own RPC. A waiting send is shown by WaitingOffer.
 */
export function SendProgress({ state, controller, onApprove }: SendProgressProps) {
  const t = useTranslations('Send');
  const approval = useTranslations('Approval');
  const cancel = { label: approval('cancel'), run: controller.cancel };
  switch (state.phase) {
    case 'idle':
    case 'waiting':
      return null;
    case 'planning':
    case 'checking':
      return <Line key={state.phase} text={t(state.phase)} actions={[cancel]} />;
    case 'ready':
    case 'refreshing':
    case 'signing':
      return <SendApproval state={state} onApprove={onApprove} onCancel={controller.cancel} />;
    case 'confirming':
    case 'sent':
    case 'failed':
    case 'unconfirmed':
      return <AfterSignature state={state} controller={controller} />;
    case 'refused':
      return <RefusalText refusal={state.refusal} />;
    case 'cancelled':
    case 'not_available':
      return <Line text={t(state.phase === 'cancelled' ? 'cancelled' : 'notAvailable')} />;
  }
}
