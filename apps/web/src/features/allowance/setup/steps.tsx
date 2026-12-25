'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { BookEntry } from '@/features/contacts/verify-book';
import { formatMoney } from '@/features/portfolio/currencies';
import { AllowanceIcon, StopIcon, SwapIcon } from '@/ui/icons';
import { AMOUNT_FIELD, CHOICE_BUTTON, ON_FIELD, PRIMARY_BUTTON } from '@/ui/styles';
import { RibbedLight } from '@/ui/ribbed-light/ribbed-light';
import { TokenLogo } from '@/ui/token-logo';
import { BLOCK } from '../sheet-parts';
import { LimitDial } from './limit-dial';
import { parseAmount, rupeeText, type AmountField, type AmountText } from './amounts';
import { NextButtons, Point, StepHead } from './parts';

/**
 * On Home: what it is, and the way in. A lit black panel, so it is not lost
 * among the cards that only list things.
 */
export function CardStep(props: { readonly onOpen: () => void }) {
  const t = useTranslations('Allowance.setup');
  return (
    <section
      className={`${ON_FIELD} lit relative gap-4 overflow-hidden py-6 [&>:not(canvas)]:relative lg:px-6`}
    >
      <RibbedLight low={0.05} calm />
      <LimitDial />
      <h2 className="wide text-2xl leading-snug">{t('card')}</h2>
      <p className="text-muted-foreground">{t('intro.1')}</p>
      <button type="button" className={PRIMARY_BUTTON} onClick={props.onOpen}>
        {t('setUp')}
      </button>
    </section>
  );
}

export function IntroStep(props: { readonly onNext: () => void; readonly onClose: () => void }) {
  const t = useTranslations('Allowance.setup');
  return (
    <>
      <StepHead title={t('intro.1')} />
      <ul className="flex flex-col divide-y divide-dashed divide-border">
        <Point icon={<AllowanceIcon />}>{t('intro.2')}</Point>
        <Point icon={<SwapIcon />}>{t('intro.3')}</Point>
        <Point icon={<StopIcon />}>{t('intro.4')}</Point>
      </ul>
      <NextButtons onNext={props.onNext} onClose={props.onClose} />
    </>
  );
}

/** The tick on a chosen button. Screen readers hear aria-pressed instead. */
function Tick({ shown }: { readonly shown: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex size-6 shrink-0 items-center justify-center rounded-md border text-sm ${
        shown
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-muted-foreground text-transparent'
      }`}
    >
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
      <StepHead step={1} title={t('who.title')} />
      <p className="text-muted-foreground">{t('who.hint')}</p>
      <div className="flex flex-col gap-2">
        <button
          type="button"
          className={`${CHOICE_BUTTON} justify-start gap-4 text-left`}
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
              className={`${CHOICE_BUTTON} justify-start gap-4 py-3 text-left`}
              aria-pressed={chosen}
              onClick={() => {
                props.onToggle(contact.address);
              }}
            >
              <Tick shown={chosen} />
              <span className="flex min-w-0 flex-col">
                <span className="font-semibold">{contact.name} </span>
                <span className="font-mono text-xs font-normal break-all text-muted-foreground">
                  {contact.address}
                </span>
              </span>
            </button>
          );
        })}
      </div>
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
  const typed = { SOL: props.amounts.sol, USDC: props.amounts.usdc, USDT: props.amounts.usdt };
  return (
    <>
      <StepHead step={2} title={t('amount.title')} />
      <div className="flex flex-col gap-3">
        {props.fields?.map((field) => (
          <AmountFieldView
            key={field.symbol}
            field={field}
            value={typed[field.symbol]}
            onChange={props.onChange}
          />
        ))}
      </div>
      {props.noPrice && (
        <p role="status" className="font-medium">
          {t('noPrice')}
        </p>
      )}
      {props.over && (
        <p role="status" className="font-medium">
          {t('over')}
        </p>
      )}
      <NextButtons disabled={!props.ready} onNext={props.onNext} onClose={props.onClose} />
    </>
  );
}

/** One token's box: the most that can go in above it, what that is in rupees below. */
function AmountFieldView(props: {
  readonly field: AmountField;
  readonly value: string;
  readonly onChange: (symbol: AmountField['symbol'], value: string) => void;
}) {
  const t = useTranslations('Allowance.setup');
  const { symbol, decimals, priceMinor, most } = props.field;
  const rupees = rupeeText(parseAmount(props.value, decimals) ?? 0n, priceMinor, decimals);
  const locale = useLocale();
  return (
    <label className={BLOCK}>
      <span className="flex items-center gap-3">
        <TokenLogo symbol={symbol} className="size-8" />
        <span className="wide">{t(`token.${symbol}`)}</span>
        <span className="ml-auto text-sm text-muted-foreground tabular-nums">
          {t('amount.most', { amount: most })}
        </span>
      </span>
      <input
        className={AMOUNT_FIELD}
        inputMode="decimal"
        autoComplete="off"
        placeholder="0.00"
        value={props.value}
        onChange={(event) => {
          props.onChange(symbol, event.target.value);
        }}
      />
      <span className="text-sm text-muted-foreground tabular-nums">
        {t('amount.worth', { value: formatMoney(Number(rupees), 'INR', locale) })}
      </span>
    </label>
  );
}
