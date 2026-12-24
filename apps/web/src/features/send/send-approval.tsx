'use client';

import { TOKENS } from '@voxsol/intents/tokens';
import { formatTokenAmount, shortAddress } from '@voxsol/spoken-preview';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { ApprovalSheet } from '@/features/approval/approval-sheet';
import { formatMoney } from '@/features/portfolio/currencies';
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
    <div>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/**
 * For an amount typed in rupees or dollars: what the user typed and the
 * rate it was converted at (one token in that currency, the server's
 * figures, already held to the bands in rate-bands.ts), beside the exact
 * token amount above.
 */
function TypedRows({ send }: { readonly send: PreparedSend }) {
  const t = useTranslations('Send');
  const locale = useLocale();
  const { amount, token } = send.choice;
  if (amount.unit === 'token') return null;
  const currency = amount.unit === 'inr' ? 'INR' : 'USD';
  const usd = send.prices.usdPrices[token] ?? 0;
  const perToken = currency === 'INR' ? usd * (send.prices.inrPerUsd ?? 0) : usd;
  return (
    <>
      <Row label={t('typed')}>{formatMoney(Number(amount.value), currency, locale)}</Row>
      <Row label={t('rate')}>
        {t('rateValue', { token, rate: formatMoney(perToken, currency, locale) })}
      </Row>
    </>
  );
}

/**
 * What the user approves, row by row, all from this browser: the exact
 * token amount (from the approval it built), what was typed and the rate
 * for a rupee or dollar amount, the contact's name with the address in
 * short and in full (from the verified book), and the fee and any deposit
 * (from its own simulation). The rupee values are the server's estimates,
 * and say so.
 */
function SendDetails({ send }: { readonly send: PreparedSend }) {
  const t = useTranslations('Send');
  const { approval, choice, preview } = send;
  const deposit = preview.diff.accountDeposit;
  const mint = TOKENS[approval.token].mint;
  return (
    <div className="flex flex-col gap-4">
      <dl className="facts">
        <Row label={t('sendsExactly')}>
          {formatTokenAmount({ mint, baseUnits: approval.amount })}
        </Row>
        <TypedRows send={send} />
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
      <p className="text-sm text-muted-foreground">{t('estimateNote')}</p>
    </div>
  );
}

/**
 * The approval sheet for a send, with its warnings, its notice and what it
 * is waiting on. While the passkey prompt is open there is no Cancel: the
 * prompt is Privy's, and what it returns is either sent or refused for good.
 */
export function SendApproval({ state, onApprove, onCancel }: SendApprovalProps) {
  const t = useTranslations('Send');
  const signing = useTranslations('SigningFailure');
  const warning = useTranslations('TokenWarning');
  const { send } = state;
  const warnings = tokenWarnings(send.approval.token).map((each) => warning(each.key, each.values));
  const ready = state.phase === 'ready' ? state : null;
  const changed = state.phase === 'signing' ? false : state.changed;
  const renewing = state.phase === 'signing' && state.renewing;
  let notice: string | null = null;
  if (ready !== null && ready.problem !== null) notice = signing(ready.problem);
  else if (changed) notice = t('changed');
  return (
    <ApprovalSheet
      from="main"
      preview={send.preview}
      details={<SendDetails send={send} />}
      warnings={warnings}
      notice={notice}
      busy={state.phase === 'ready' ? null : t(renewing ? 'refreshing' : state.phase)}
      canApprove={ready !== null && !ready.held}
      onApprove={onApprove}
      onCancel={state.phase === 'signing' && !renewing ? null : onCancel}
    />
  );
}
