'use client';

import { useTranslations } from 'next-intl';
import { SECONDARY_BUTTON } from '@/ui/styles';
import { RefusalText } from './refusal-text';
import { SendApproval } from './send-approval';
import type { SendController } from './send-controller';
import type { SendState } from './send-state';

interface LineProps {
  readonly text: string;
  readonly action?: { readonly label: string; readonly run: () => void };
}

/** A line of status, and the one thing the user can do about it. */
function Line({ text, action }: LineProps) {
  return (
    <div className="flex flex-col gap-2">
      <p role="status">{text}</p>
      {action !== undefined && (
        <button type="button" className={`${SECONDARY_BUTTON} self-start`} onClick={action.run}>
          {action.label}
        </button>
      )}
    </div>
  );
}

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
    case 'submitting':
      return (
        <Line text={t(state.phase)} {...(state.phase === 'submitting' ? {} : { action: cancel })} />
      );
    case 'ready':
    case 'refreshing':
    case 'signing':
      return <SendApproval state={state} onApprove={onApprove} onCancel={controller.cancel} />;
    case 'confirming':
      return state.slow ? (
        <Line text={t('slow')} action={{ label: t('checkAgain'), run: controller.checkAgain }} />
      ) : (
        <Line text={t('confirming')} />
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
