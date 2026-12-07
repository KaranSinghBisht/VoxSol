'use client';

import { TOKENS } from '@voxsol/intents/tokens';
import { formatTokenAmount, shortAddress } from '@voxsol/spoken-preview';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { ApprovalSheet } from '@/features/approval/approval-sheet';
import { tokenWarnings } from '@/features/token-policy/warnings';
import type { PreparedSend, SendState } from './send-state';

export type SheetState = Extract<SendState, { phase: 'ready' | 'refreshing' | 'signing' }>;

interface SendApprovalProps {
  readonly state: SheetState;
  /** The controller's approve: called straight from the tap. */
  readonly onApprove: () => void;
  readonly onCancel: () => void;
}

/** SOL in lamports as the screen shows it; nothing at all reads "0 SOL". */
function solText(lamports: bigint): string {
  return lamports === 0n
    ? '0 SOL'
    : formatTokenAmount({ mint: TOKENS.SOL.mint, baseUnits: lamports });
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/**
 * What the user approves, row by row, all from this browser: the exact
 * token amount (from the approval it built), the contact's name with the
 * address in short and in full (from the verified book), and the fee and
 * any deposit (from its own simulation).
 */
function SendDetails({ send }: { readonly send: PreparedSend }) {
  const t = useTranslations('Send');
  const { approval, choice, preview } = send;
  const deposit = preview.diff.accountDeposit;
  const amount = formatTokenAmount({
    mint: TOKENS[approval.token].mint,
    baseUnits: approval.amount,
  });
  return (
    <dl className="flex flex-col gap-2">
      <Row label={t('sendsExactly')}>{amount}</Row>
      <Row label={t('recipient')}>{choice.contact.name}</Row>
      <Row label={t('shortAddress')}>
        <span className="font-mono">{shortAddress(choice.contact.address)}</span>
      </Row>
      <Row label={t('fullAddress')}>
        <span className="font-mono text-sm break-all select-all">{choice.contact.address}</span>
      </Row>
      <Row label={t('fee')}>{solText(preview.diff.networkFee.lamports)}</Row>
      {deposit !== undefined && (
        <Row label={t('deposit', { name: choice.contact.name, token: approval.token })}>
          {solText(deposit.lamports)}
        </Row>
      )}
    </dl>
  );
}

/** The approval sheet for a send, with its warnings, its notice and what it is waiting on. */
export function SendApproval({ state, onApprove, onCancel }: SendApprovalProps) {
  const t = useTranslations('Send');
  const signing = useTranslations('SigningFailure');
  const warning = useTranslations('TokenWarning');
  const { send } = state;
  const warnings = tokenWarnings(send.approval.token).map((each) => warning(each.key, each.values));
  let notice: string | null = null;
  if (state.phase === 'ready' && state.problem !== null) notice = signing(state.problem);
  else if (state.phase === 'ready' && state.changed) notice = t('changed');
  const busy = state.phase === 'ready' ? null : t(state.phase);
  return (
    <ApprovalSheet
      preview={send.preview}
      details={<SendDetails send={send} />}
      warnings={warnings}
      notice={notice}
      busy={busy}
      onApprove={onApprove}
      onCancel={onCancel}
    />
  );
}
