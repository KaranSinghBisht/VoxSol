'use client';

import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { TokenLogo } from '@/ui/token-logo';
import { ALLOWANCE_TOKENS } from '../constants';
import type { PermitSummary } from '../gate/summary';
import { BLOCK } from '../sheet-parts';
import { figuresFromPermit } from './figures';
import { NextButtons, StepHead } from './parts';
import type { Review, ReviewLine } from './review';

/** The last look before the approvals: the limits, who may be paid, and what it costs. */
export function CheckStep(props: {
  readonly review: Review | null;
  readonly busy: boolean;
  readonly onNext: () => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('Allowance.setup');
  const review = props.review;
  return (
    <>
      <StepHead step={3} title={t('check.title')} />
      {review === null ? (
        <p role="status">{t('checking')}</p>
      ) : (
        <>
          <Limits lines={review.lines} />
          <Payees review={review} />
          <Costs review={review} />
          <p className="font-medium">{t('check.approvals', { count: String(review.approvals) })}</p>
        </>
      )}
      <NextButtons
        disabled={review === null || props.busy}
        onNext={props.onNext}
        onClose={props.onClose}
      />
    </>
  );
}

/** A token nothing goes into, and that can never be spent, isn't part of this allowance. */
function takesPart({ goesIn, day, all }: ReviewLine): boolean {
  return [goesIn, day, all].some((amount) => amount !== '0');
}

/** Token by token: what goes in, and the most it can spend in a day and in all. */
function Limits({ lines }: { readonly lines: readonly ReviewLine[] }) {
  const t = useTranslations('Allowance.setup');
  return (
    <section className={BLOCK}>
      <h3 className="font-semibold">{t('check.limits')}</h3>
      <ul className="flex flex-col divide-y divide-dashed divide-border">
        {lines.filter(takesPart).map((line) => (
          <li key={line.symbol} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
            <p className="flex items-center gap-2.5 font-semibold">
              <TokenLogo symbol={line.symbol} className="size-7" />
              {line.symbol}
            </p>
            <dl className="flex flex-col gap-1.5">
              <Limit label={t('check.goesIn')} amount={line.goesIn} symbol={line.symbol} />
              <Limit label={t('check.day')} amount={line.day} symbol={line.symbol} />
              <Limit label={t('check.all')} amount={line.all} symbol={line.symbol} />
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The amount goes to its own line before it would break in two. */
function Limit(props: {
  readonly label: string;
  readonly amount: string;
  readonly symbol: string;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4">
      <dt className="text-sm text-muted-foreground">{props.label}</dt>
      <dd className="font-medium whitespace-nowrap tabular-nums">
        {props.amount} {props.symbol}
      </dd>
    </div>
  );
}

/** Each person by name, with the whole address the money would go to. */
function Payees({ review }: { readonly review: Review }) {
  const t = useTranslations('Allowance.setup');
  return (
    <section className={BLOCK}>
      <h3 className="font-semibold">{t('who.title')}</h3>
      {review.nobody && <p>{t('check.nobody')}</p>}
      <ul className="flex flex-col divide-y divide-dashed divide-border">
        {review.pays.map((pay) => (
          <li key={`${pay.address}-${pay.symbol}`} className="py-3 first:pt-0 last:pb-0">
            <p>{t('check.pays', { name: pay.name, amount: pay.amount, symbol: pay.symbol })}</p>
            <p className="font-mono text-sm break-all text-muted-foreground">{pay.address}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Costs({ review }: { readonly review: Review }) {
  const t = useTranslations('Allowance.setup');
  return (
    <section className={BLOCK}>
      <h3 className="font-semibold">{t('check.cost')}</h3>
      <ul className="flex flex-col gap-2 text-sm text-muted-foreground">
        <li>{t('check.network', { fee: review.fee })}</li>
        <li>{t('check.float', { float: review.floatSol })}</li>
        <li>{t('check.rent')}</li>
      </ul>
    </section>
  );
}

function amountOf(mint: string, baseUnits: bigint): string {
  const token = ALLOWANCE_TOKENS.find((item) => item.mint === mint);
  if (token === undefined) return baseUnits.toString();
  return `${baseUnitsToDecimal(baseUnits, token.decimals)} ${token.symbol}`;
}

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** What one approval does, read off its own simulation: amounts first, then the fee. */
export function ApproveFigures(props: { readonly summary: PermitSummary }) {
  const t = useTranslations('Allowance.setup');
  const figures = figuresFromPermit(props.summary);
  const { movements } = props.summary.observed;
  const amounts = (way: 'leaves' | 'arrives', label: string) =>
    movements
      .filter((movement) => movement[way] > 0n)
      .map((movement) => (
        <Fact key={`${way}-${movement.mint}`} label={label}>
          <span className="text-lg font-semibold tabular-nums">
            {amountOf(movement.mint, movement[way])}
          </span>
        </Fact>
      ));
  const sol = (lamports: bigint) => `${baseUnitsToDecimal(lamports, 9)} SOL`;
  return (
    <dl className="facts rounded-2xl bg-card p-5">
      {amounts('leaves', t('approve.leavesLabel'))}
      {amounts('arrives', t('approve.arrivesLabel'))}
      {figures.deposits > 0n && (
        <Fact label={t('approve.depositsLabel')}>{sol(figures.deposits)}</Fact>
      )}
      {figures.float > 0n && <Fact label={t('approve.floatLabel')}>{sol(figures.float)}</Fact>}
      <Fact label={t('approve.feeLabel')}>{sol(figures.fee)}</Fact>
    </dl>
  );
}
