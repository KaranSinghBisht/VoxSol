'use client';

import { TOKENS } from '@voxsol/intents/tokens';
import { formatTokenAmount } from '@voxsol/spoken-preview';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { SECONDARY_BUTTON } from '@/ui/styles';
import { outcomeKey } from './outcome-words';
import { RefusalText } from './refusal-text';
import { SendApproval } from './send-approval';
import type { SendController } from './send-controller';
import type { ConfirmView, PreparedSend, SendState } from './send-state';

interface Action {
  readonly label: string;
  readonly run: () => void;
}

interface LineProps {
  readonly text: string;
  /** The payment the line is about, when this screen knows it. */
  readonly about?: string | null;
  readonly actions?: readonly Action[];
}

/**
 * A line of status, and what the user can do about it. It takes the focus
 * when it appears, so after the sheet closes the keyboard and a screen
 * reader carry on from what happened.
 */
export function Line({ text, about = null, actions = [] }: LineProps) {
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    line.current?.focus();
  }, []);
  return (
    <div className="flex flex-col gap-2">
      <p role="status" ref={line} tabIndex={-1}>
        {about !== null && <strong className="block text-lg">{about}</strong>} {text}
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
  /** Back to an empty form, once a payment has gone or may have. One that failed goes back into it. */
  readonly onReset: () => void;
}

/** After a signature: still confirming, sent and final, failed, or couldn't confirm. */
function AfterSignature({
  state,
  controller,
  onReset,
}: {
  readonly state: Extract<SendState, { phase: 'confirming' | 'sent' | 'failed' | 'unconfirmed' }>;
  readonly controller: SendController;
  readonly onReset: () => void;
}) {
  const t = useTranslations('Send');
  const about = usePaymentWords(state.target.send);
  const checkAgain = { label: t('checkAgain'), run: controller.checkAgain };
  switch (state.phase) {
    case 'confirming':
      return state.slow ? (
        <Line about={about} text={t('slow')} actions={[checkAgain]} />
      ) : (
        <Line about={about} text={t(CONFIRMING_KEYS[state.view])} />
      );
    case 'sent':
    case 'failed': {
      const next =
        state.phase === 'sent'
          ? { label: t('another'), run: onReset }
          : { label: t('startOver'), run: controller.reset };
      return <Line about={about} text={t(outcomeKey(state))} actions={[next]} />;
    }
    case 'unconfirmed': {
      // Cancel only fences a proposal the server still lists as pending: no Review here, ever.
      const cancel = { label: t('cancelWaiting'), run: controller.cancel };
      const done = { label: t('done'), run: onReset };
      const actions = state.target.pendingOnServer
        ? [checkAgain, cancel, done]
        : [checkAgain, done];
      return <Line about={about} text={t(outcomeKey(state))} actions={actions} />;
    }
  }
}

/**
 * The payment in words, from the approval this browser built: the exact
 * amount and the contact's name. Null for one picked up after a reload,
 * whose approval is gone.
 */
function usePaymentWords(send: PreparedSend | null): string | null {
  const t = useTranslations('Send');
  if (send === null) return null;
  const { amount, token } = send.approval;
  return t('what', {
    amount: formatTokenAmount({ mint: TOKENS[token].mint, baseUnits: amount }),
    name: send.choice.contact.name,
  });
}

/**
 * Where a send stands, in plain words: preparing, checking, the approval
 * sheet, sending, still confirming, sent and final, failed (saying whether
 * anything left the wallet), couldn't confirm, and every refusal before
 * signing. After a signature, sent and failed come only from this
 * browser's own RPC. A waiting send is shown by WaitingOffer.
 */
export function SendProgress({ state, controller, onApprove, onReset }: SendProgressProps) {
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
      return <AfterSignature state={state} controller={controller} onReset={onReset} />;
    case 'refused':
      return <RefusalText refusal={state.refusal} />;
    case 'cancelled':
    case 'not_available':
      return <Line text={t(state.phase === 'cancelled' ? 'cancelled' : 'notAvailable')} />;
  }
}
