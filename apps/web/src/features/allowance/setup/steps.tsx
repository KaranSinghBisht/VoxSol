'use client';

import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import { useTranslations } from 'next-intl';
import type { BookEntry } from '@/features/contacts/verify-book';
import { ALLOWANCE_TOKENS } from '../constants';
import { CARD, CHOICE_BUTTON, FIELD, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import { parseAmount, rupeeText, type AmountField, type AmountText } from './amounts';
import type { PermitSummary } from '../gate/summary';
import { figuresFromPermit } from './figures';
import type { Review } from './review';

function NextButtons(props: {
  readonly disabled?: boolean;
  readonly onNext: () => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('Allowance.setup');
  const off = props.disabled === true;
  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        className={`${PRIMARY_BUTTON} aria-disabled:opacity-60`}
        aria-disabled={off}
        onClick={() => {
          if (!off) props.onNext();
        }}
      >
        {t('continue')}
      </button>
      <button type="button" className={SECONDARY_BUTTON} onClick={props.onClose}>
        {t('cancel')}
      </button>
    </div>
  );
}

export function IntroStep(props: { readonly onNext: () => void; readonly onClose: () => void }) {
  const t = useTranslations('Allowance.setup');
  return (
    <>
      <h2 className="text-lg font-semibold">{t('intro.1')}</h2>
      <p>{t('intro.2')}</p>
      <p>{t('intro.3')}</p>
      <p>{t('intro.4')}</p>
      <NextButtons onNext={props.onNext} onClose={props.onClose} />
    </>
  );
}

/** The tick on a chosen button. Screen readers hear aria-pressed instead. */
function Tick({ shown }: { readonly shown: boolean }) {
  return (
    <span aria-hidden="true" className={`w-4 shrink-0 ${shown ? '' : 'invisible'}`}>
      ✓
    </span>
  );
}

export function WhoStep(props: {
  readonly contacts: readonly BookEntry[];
  readonly selected: readonly string[];
  readonly onToggle: (address: string) => void;
  readonly onNobody: () => void;
  readonly onNext: () => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('Allowance.setup');
  return (
    <>
      <h2 className="text-lg font-semibold">{t('who.title')}</h2>
      <p>{t('who.hint')}</p>
      <button
        type="button"
        className={CHOICE_BUTTON}
        aria-pressed={props.selected.length === 0}
        onClick={props.onNobody}
      >
        <Tick shown={props.selected.length === 0} />
        {t('who.nobody')}
      </button>
      {props.contacts.map((contact) => {
        const chosen = props.selected.includes(contact.address);
        return (
          <button
            key={contact.address}
            type="button"
            className={`${CHOICE_BUTTON} py-2`}
            aria-pressed={chosen}
            onClick={() => {
              props.onToggle(contact.address);
            }}
          >
            <Tick shown={chosen} />
            <span className="flex min-w-0 flex-col items-start text-left">
              <span>{contact.name} </span>
              <span className="font-mono text-xs font-normal break-all">{contact.address}</span>
            </span>
          </button>
        );
      })}
      <NextButtons onNext={props.onNext} onClose={props.onClose} />
    </>
  );
}

export function AmountStep(props: {
  readonly fields: readonly AmountField[] | null;
  readonly amounts: AmountText;
  readonly noPrice: boolean;
  readonly over: boolean;
  /** Whether the amounts can be used, so Continue does something. */
  readonly ready: boolean;
  readonly onChange: (symbol: AmountField['symbol'], value: string) => void;
  readonly onNext: () => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('Allowance.setup');
  return (
    <>
      <h2 className="text-lg font-semibold">{t('amount.title')}</h2>
      {props.noPrice && <p role="status">{t('noPrice')}</p>}
      {props.over && <p role="status">{t('over')}</p>}
      {props.fields?.map((field) => (
        <AmountFieldView
          key={field.symbol}
          field={field}
          value={
            field.symbol === 'SOL'
              ? props.amounts.sol
              : field.symbol === 'USDC'
                ? props.amounts.usdc
                : props.amounts.usdt
          }
          onChange={props.onChange}
        />
      ))}
      <NextButtons disabled={!props.ready} onNext={props.onNext} onClose={props.onClose} />
    </>
  );
}

function AmountFieldView(props: {
  readonly field: AmountField;
  readonly value: string;
  readonly onChange: (symbol: AmountField['symbol'], value: string) => void;
}) {
  const t = useTranslations('Allowance.setup');
  const shown = rupeeText(
    parseAmount(props.value, props.field.decimals) ?? 0n,
    props.field.priceMinor,
    props.field.decimals,
  );
  const label =
    props.field.symbol === 'SOL'
      ? t('token.SOL')
      : props.field.symbol === 'USDC'
        ? t('token.USDC')
        : t('token.USDT');
  return (
    <label className="flex flex-col gap-2">
      {label}
      <input
        className={FIELD}
        inputMode="decimal"
        value={props.value}
        onChange={(event) => {
          props.onChange(props.field.symbol, event.target.value);
        }}
      />
      <p>{t('amount.most', { amount: props.field.most })}</p>
      <p>{t('amount.worth', { rupees: shown })}</p>
    </label>
  );
}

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
      <h2 className="text-lg font-semibold">{t('check.title')}</h2>
      {review === null && <p role="status">{t('checking')}</p>}
      {review?.lines.map((line) => (
        <div key={line.symbol}>
          <p>{t('check.goesIn', { symbol: line.symbol, amount: line.goesIn })}</p>
          <p>{t('check.day', { symbol: line.symbol, amount: line.day })}</p>
          <p>{t('check.all', { symbol: line.symbol, amount: line.all })}</p>
        </div>
      ))}
      {review?.nobody === true && <p>{t('check.nobody')}</p>}
      {review?.pays.map((pay) => (
        <div key={`${pay.address}-${pay.symbol}`}>
          <p>{t('check.pays', { name: pay.name, amount: pay.amount, symbol: pay.symbol })}</p>
          <p className="font-mono text-sm break-all">{pay.address}</p>
        </div>
      ))}
      {review !== null && (
        <>
          <p>{t('check.cost')}</p>
          <p>{t('check.rent')}</p>
          <p>{t('check.float', { float: review.floatSol })}</p>
          <p>{t('check.network', { fee: review.fee })}</p>
          <p>{t('check.approvals', { count: String(review.approvals) })}</p>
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

function movementText(mint: string, leaves: bigint): string {
  const token = ALLOWANCE_TOKENS.find((item) => item.mint === mint);
  if (token === undefined) return leaves.toString();
  return `${baseUnitsToDecimal(leaves, token.decimals)} ${token.symbol}`;
}

export function ApproveFigures(props: { readonly summary: PermitSummary }) {
  const t = useTranslations('Allowance.setup');
  const figures = figuresFromPermit(props.summary);
  return (
    <>
      <p>{t('approve.fee', { fee: baseUnitsToDecimal(figures.fee, 9) })}</p>
      {props.summary.observed.movements.map((movement) => (
        <p key={movement.mint}>
          {t('approve.leaves', { amount: movementText(movement.mint, movement.leaves) })}
        </p>
      ))}
      <p>{t('approve.deposits', { amount: baseUnitsToDecimal(figures.deposits, 9) })}</p>
      {figures.float > 0n && (
        <p>{t('approve.float', { amount: baseUnitsToDecimal(figures.float, 9) })}</p>
      )}
    </>
  );
}

export function CardStep(props: { readonly onOpen: () => void }) {
  const t = useTranslations('Allowance.setup');
  return (
    <section className={CARD}>
      <h2 className="text-lg font-semibold">{t('card')}</h2>
      <button type="button" className={PRIMARY_BUTTON} onClick={props.onOpen}>
        {t('continue')}
      </button>
    </section>
  );
}
