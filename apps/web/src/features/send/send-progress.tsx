'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { SECONDARY_BUTTON } from '@/ui/styles';
import { RefusalText } from './refusal-text';
import { SendApproval } from './send-approval';
import type { SendController } from './send-controller';
import type { ConfirmView, SendState } from './send-state';

interface LineProps {
  readonly text: string;
  readonly action?: { readonly label: string; readonly run: () => void };
}

/**
 * A line of status, and the one thing the user can do about it. It takes
 * the focus when it appears, so after the sheet closes the keyboard and a
 * screen reader carry on from what happened.
 */
function Line({ text, action }: LineProps) {
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    line.current?.focus();
  }, []);
  return (
    <div className="flex flex-col gap-2">
      <p role="status" ref={line} tabIndex={-1}>
        {text}
      </p>
      {action !== undefined && (
        <button type="button" className={`${SECONDARY_BUTTON} self-start`} onClick={action.run}>
          {action.label}
        </button>
      )}
    </div>
  );
}

/** What "still confirming" says: what the server last said, never as the outcome. */
const CONFIRMING_KEYS: Readonly<
  Record<ConfirmView, 'confirming' | 'confirmingUnknown' | 'confirmingServerFinal'>
> = {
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

/**
 * Where a send stands, in plain words: preparing, checking, the approval
 * sheet, sending, still confirming, sent and final, or failed (saying
 * whether anything left the wallet), and every refusal before signing.
 * After a signature, sent and failed come only from this browser's own RPC.
 */
export function SendProgress({ state, controller, onApprove }: SendProgressProps) {
  const t = useTranslations('Send');
  const approval = useTranslations('Approval');
  const cancel = { label: approval('cancel'), run: controller.cancel };
  switch (state.phase) {
    case 'idle':
      return null;
    case 'planning':
    case 'checking':
      return <Line key={state.phase} text={t(state.phase)} action={cancel} />;
    case 'submitting':
      return <Line text={t('submitting')} />;
    case 'ready':
    case 'refreshing':
    case 'signing':
      return <SendApproval state={state} onApprove={onApprove} onCancel={controller.cancel} />;
    case 'confirming':
      return state.slow ? (
        <Line text={t('slow')} action={{ label: t('checkAgain'), run: controller.checkAgain }} />
      ) : (
        <Line text={t(CONFIRMING_KEYS[state.view])} />
      );
    case 'sent':
      return <Line text={t('sent')} action={{ label: t('another'), run: controller.reset }} />;
    case 'failed':
      return (
        <Line
          text={t(`failed.${state.failure}`)}
          action={{ label: t('startOver'), run: controller.reset }}
        />
      );
    case 'refused':
      return <RefusalText refusal={state.refusal} />;
    case 'cancelled':
    case 'not_available':
      return <Line text={t(state.phase === 'cancelled' ? 'cancelled' : 'notAvailable')} />;
  }
}
