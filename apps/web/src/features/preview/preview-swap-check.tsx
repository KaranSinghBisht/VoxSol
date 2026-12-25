'use client';

import { TOKENS } from '@voxsol/intents/tokens';
import { describeBalanceDiff, type BalanceDiff } from '@voxsol/spoken-preview';
import { useLocale, useTranslations } from 'next-intl';
import { ApprovalSheet } from '@/features/approval/approval-sheet';

const NOTHING = () => undefined;

/** A made-up swap with a long amount, which the check must show whole. */
const SAMPLE_DIFF: BalanceDiff = {
  movements: [
    {
      direction: 'out',
      mint: TOKENS.USDC.mint,
      baseUnits: 15_000_000n,
      value: { amount: 1350, currency: 'INR' },
      counterparty: { kind: 'swap', venue: 'Jupiter' },
    },
    {
      direction: 'in',
      mint: TOKENS.SOL.mint,
      baseUnits: 99_740_231n,
      value: { amount: 1346, currency: 'INR' },
    },
  ],
  networkFee: { lamports: 25_000n, value: { amount: 0.34, currency: 'INR' } },
};

/** The check of a swap the AI allowance pays for, approving nothing. */
export function PreviewSwapCheck() {
  const t = useTranslations('Allowance.spend');
  const locale = useLocale();
  const preview = {
    diff: SAMPLE_DIFF,
    text: describeBalanceDiff(SAMPLE_DIFF, locale, 'text'),
    speech: describeBalanceDiff(SAMPLE_DIFF, locale, 'speech'),
  };
  return (
    <div>
      <ApprovalSheet
        from="allowance"
        preview={preview}
        details={<p>{t('leftAfter', { amount: '2.5 USDC' })}</p>}
        warnings={[]}
        notice={null}
        busy={null}
        canApprove
        onApprove={NOTHING}
        onCancel={NOTHING}
      />
    </div>
  );
}
