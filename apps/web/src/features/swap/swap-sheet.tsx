'use client';

import { TOKENS, tokenForMint } from '@voxsol/intents/tokens';
import { formatTokenAmount } from '@voxsol/spoken-preview';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { ApprovalSheet } from '@/features/approval/approval-sheet';
import { checkFacts, drawnRows } from '@/features/approval/check-facts';
import { DRAWN_ABOVE } from '@/features/approval/check-hero';
import { tokenWarnings } from '@/features/token-policy/warnings';
import { feePercentOf, ORACLE_GAP_SHOWN_BPS } from './bounds';
import type { PreparedSwap, SwapState } from './swap-state';
import { SWAP_ENGINE } from './swap-preview';

export type SwapSheetState = Extract<SwapState, { phase: 'ready' | 'refreshing' | 'signing' }>;

interface RowProps {
  readonly label: string;
  readonly children: ReactNode;
  /** The check draws these same words large above the list: here they are only read out. */
  readonly drawn?: boolean;
}

function Row({ label, children, drawn = false }: RowProps) {
  return (
    <div className={drawn ? DRAWN_ABOVE : undefined}>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const solText = (lamports: bigint) =>
  formatTokenAmount({ mint: TOKENS.SOL.mint, baseUnits: lamports });

/** Jupiter's fee as the sheet states it: the amount when known, and the rate always. */
function FeeRow({ swap }: { readonly swap: PreparedSwap }) {
  const t = useTranslations('Swap');
  const fee = swap.facts.routingFee;
  const percent = fee === null ? null : feePercentOf(fee.bps);
  let text = t('routingFeeNone');
  if (fee !== null && percent !== null) {
    const rate = t('routingFeeRate', { percent });
    const token = tokenForMint(fee.mint);
    text =
      fee.amount === null || token === null
        ? rate
        : `${formatTokenAmount({ mint: fee.mint, baseUnits: BigInt(fee.amount) })} (${rate})`;
  }
  return <Row label={t('routingFee')}>{text}</Row>;
}

/** The minimum's gap to the rate this browser checked, said aloud on the sheet once it is over 1%. */
function GapNote({ gapBps }: { readonly gapBps: bigint | null }) {
  const t = useTranslations('Swap');
  if (gapBps === null || gapBps <= ORACLE_GAP_SHOWN_BPS) return null;
  const percent = `${(gapBps / 100n).toString()}.${(gapBps % 100n).toString().padStart(2, '0')}`;
  return <p role="note">{t('oracleGap', { percent })}</p>;
}

/**
 * What the user approves, row by row, all from this browser: the exact
 * input and the minimum from the approval it built, Jupiter's quote and
 * routing fee (bounded, the server's figures), the network fee and any
 * deposit from its own simulation, the engine "Jupiter Ultra" as its
 * license requires, and which way the rate was checked. A row leaves the
 * screen only when the check above it draws the very same thing.
 */
function SwapDetails({ swap }: { readonly swap: PreparedSwap }) {
  const t = useTranslations('Swap');
  const { approval, preview, facts } = swap;
  const gives = formatTokenAmount({
    mint: TOKENS[approval.input.token].mint,
    baseUnits: approval.input.maxAmount,
  });
  const outMint = TOKENS[approval.output.token].mint;
  const gets = formatTokenAmount({ mint: outMint, baseUnits: approval.output.minAmount });
  const drawn = drawnRows(checkFacts(preview.diff), { gives, gets });
  const deposit = preview.diff.accountDeposit;
  const solInvolved = approval.input.token === 'SOL' || approval.output.token === 'SOL';
  return (
    <div className="flex flex-col gap-4">
      <dl className="facts">
        <Row label={t('givesExactly')} drawn={drawn.gives}>
          {gives}
        </Row>
        <Row label={t('getsAtLeast')} drawn={drawn.gets}>
          {gets}
        </Row>
        <Row label={t('quoted')}>
          {formatTokenAmount({ mint: outMint, baseUnits: BigInt(facts.quoted) })}
        </Row>
        <FeeRow swap={swap} />
        <Row label={t('networkFee')}>
          {swap.walletPays ? solText(preview.diff.networkFee.lamports) : t('networkFeeSponsored')}
        </Row>
        {deposit !== undefined && (
          <Row label={t('deposit', { token: approval.output.token })}>
            {solText(deposit.lamports)}
          </Row>
        )}
        <Row label={t('engine')}>{SWAP_ENGINE}</Row>
      </dl>
      <GapNote gapBps={swap.oracleGapBps} />
      <p className="text-sm text-muted-foreground">
        {t(solInvolved ? 'rateChecked' : 'rateCheckedStable')}
      </p>
      <p className="text-sm text-muted-foreground">{t('estimateNote')}</p>
    </div>
  );
}

interface SwapSheetProps {
  readonly state: SwapSheetState;
  readonly onApprove: () => void;
  readonly onCancel: () => void;
}

/** The approval sheet for a swap; no Cancel while the passkey prompt is open. */
export function SwapSheet({ state, onApprove, onCancel }: SwapSheetProps) {
  const t = useTranslations('Swap');
  const signing = useTranslations('SigningFailure');
  const warning = useTranslations('TokenWarning');
  const { swap } = state;
  const warnings = tokenWarnings(swap.approval.output.token).map((each) =>
    warning(each.key, each.values),
  );
  const ready = state.phase === 'ready' ? state : null;
  const changed = state.phase === 'signing' ? false : state.changed;
  const renewing = state.phase === 'signing' && state.renewing;
  let notice: string | null = null;
  if (ready?.problem) notice = signing(ready.problem);
  else if (changed) notice = t('changed');
  return (
    <ApprovalSheet
      from="main"
      preview={swap.preview}
      details={<SwapDetails swap={swap} />}
      warnings={warnings}
      notice={notice}
      busy={state.phase === 'ready' ? null : t(renewing ? 'refreshing' : state.phase)}
      canApprove={ready !== null && !ready.held}
      onApprove={onApprove}
      onCancel={state.phase === 'signing' && !renewing ? null : onCancel}
    />
  );
}
