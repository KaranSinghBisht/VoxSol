'use client';

import { TOKENS } from '@voxsol/intents/tokens';
import { formatTokenAmount } from '@voxsol/spoken-preview';
import { useTranslations } from 'next-intl';
import { Ending, ExplorerLink } from '@/features/approval/ending';
import { ActionButton, StatusLine } from '@/features/approval/status-line';
import { outcomeKey } from './outcome-words';
import { RefusalText } from './refusal-text';
import { SendApproval } from './send-approval';
import type { SendController } from './send-controller';
import type { ConfirmView, PreparedSend, SendState } from './send-state';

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
      return (
        <Ending
          final={false}
          what={about}
          text={t(state.slow ? 'slow' : CONFIRMING_KEYS[state.view])}
        >
          {state.slow && <ActionButton action={checkAgain} />}
        </Ending>
      );
    case 'sent': {
      const another = { label: t('another'), run: onReset };
      const text = t(outcomeKey(state));
      // Signed on another device, it is only the server's word: no tick for that.
      if (!state.target.ownSignature) return <StatusLine text={text} actions={[another]} />;
      return (
        <Ending final what={about} text={text}>
          <ActionButton action={another} />
          <ExplorerLink signature={state.signature} />
        </Ending>
      );
    }
    case 'failed': {
      const next = { label: t('startOver'), run: controller.reset };
      return <StatusLine about={about} text={t(outcomeKey(state))} actions={[next]} />;
    }
    case 'unconfirmed': {
      // Cancel only fences a proposal the server still lists as pending: no Review here, ever.
      const cancel = { label: t('cancelWaiting'), run: controller.cancel };
      const done = { label: t('done'), run: onReset };
      const actions = state.target.pendingOnServer
        ? [checkAgain, cancel, done]
        : [checkAgain, done];
      return <StatusLine about={about} text={t(outcomeKey(state))} actions={actions} />;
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
      return <StatusLine key={state.phase} text={t(state.phase)} actions={[cancel]} />;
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
      return <StatusLine text={t(state.phase === 'cancelled' ? 'cancelled' : 'notAvailable')} />;
  }
}
