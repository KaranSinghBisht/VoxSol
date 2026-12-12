'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, type RefObject } from 'react';
import { ON_FIELD, PRIMARY_BUTTON, SECONDARY_BUTTON, TEXT_BUTTON } from '@/ui/styles';
import type { ExitChoices } from '../gate/types';
import type { SheetModel, StayLine } from './sheet-lines';

type Phrase = ReturnType<typeof useTranslations<'Allowance.exit'>>;

export function ExitSheet({
  sheet,
  onConfirm,
  onCancel,
  onChoose,
}: {
  readonly sheet: SheetModel;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly onChoose: (choices: ExitChoices) => void;
}) {
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <section aria-labelledby={titleId} className={`${ON_FIELD} gap-4 pt-5 pb-6`}>
      <Happens sheet={sheet} titleId={titleId} heading={heading} />
      <ComesHome sheet={sheet} />
      <FeeLine fee={sheet.fee} />
      <Stays lines={sheet.stays} />
      <Notes sheet={sheet} />
      <Choices sheet={sheet} onChoose={onChoose} />
      <Actions sheet={sheet} onConfirm={onConfirm} onCancel={onCancel} />
    </section>
  );
}

function Happens({
  sheet,
  titleId,
  heading,
}: {
  readonly sheet: SheetModel;
  readonly titleId: string;
  readonly heading: RefObject<HTMLHeadingElement | null>;
}) {
  const t = useTranslations('Allowance.exit');
  const stop = sheet.happens !== 'home';
  const home = sheet.happens !== 'stop';
  return (
    <>
      {stop ? <Heading id={titleId} heading={heading} text={t(sheet.stopLine)} /> : null}
      {home ? (
        <HomeLine titled={!stop} titleId={titleId} heading={heading} text={t('sheetHome')} />
      ) : null}
    </>
  );
}

function Heading({
  id,
  heading,
  text,
}: {
  readonly id: string;
  readonly heading: RefObject<HTMLHeadingElement | null>;
  readonly text: string;
}) {
  return (
    <h3 id={id} ref={heading} tabIndex={-1} className="text-lg font-semibold outline-none">
      {text}
    </h3>
  );
}

function HomeLine({
  titled,
  titleId,
  heading,
  text,
}: {
  readonly titled: boolean;
  readonly titleId: string;
  readonly heading: RefObject<HTMLHeadingElement | null>;
  readonly text: string;
}) {
  if (titled) return <Heading id={titleId} heading={heading} text={text} />;
  return <p>{text}</p>;
}

function ComesHome({ sheet }: { readonly sheet: SheetModel }) {
  if (sheet.amounts.length === 0 && sheet.described === null) return null;
  return (
    <div className="flex flex-col gap-1">
      {sheet.described === null ? null : <p>{sheet.described}</p>}
      <ul>
        {sheet.amounts.map((row) => (
          <li key={row.mint}>
            {row.text}
            {row.beside === null ? null : (
              <span className="text-muted-foreground"> {row.beside}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function FeeLine({ fee }: { readonly fee: string }) {
  const t = useTranslations('Allowance.exit');
  if (fee === '') return <p>{t('fee')}</p>;
  return (
    <p>
      {t('fee')}: {fee}
    </p>
  );
}

function stayText(line: StayLine, t: Phrase): string {
  if (line.key === 'stuck') {
    return line.amount === null ? t('stuckPlain') : t('stuck', { amount: line.amount });
  }
  if (line.key === 'account') {
    return line.amount === null ? t('stayAccountPlain') : t('stayAccount', { amount: line.amount });
  }
  if (line.key === 'minimum') {
    return line.amount === null ? t('stayMinimumPlain') : t('stayMinimum', { amount: line.amount });
  }
  if (line.key === 'open') {
    return line.symbol === null ? t('stayOpenPlain') : t('stayOpen', { symbol: line.symbol });
  }
  if (line.key === 'wrapped') return t('stayWrapped');
  return t('stayOther');
}

function Stays({ lines }: { readonly lines: readonly StayLine[] }) {
  const t = useTranslations('Allowance.exit');
  if (lines.length === 0) return null;
  return (
    <ul>
      {lines.map((line, index) => (
        <li key={`${line.key}:${String(index)}`}>{stayText(line, t)}</li>
      ))}
    </ul>
  );
}

function Notes({ sheet }: { readonly sheet: SheetModel }) {
  const t = useTranslations('Allowance.exit');
  return (
    <>
      {sheet.rentTo === null ? null : (
        <p className="break-all">{t('rentElsewhere', { address: sheet.rentTo })}</p>
      )}
      <FloatNote sheet={sheet} />
      {sheet.continues ? <p>{t('continuesStep')}</p> : null}
    </>
  );
}

function FloatNote({ sheet }: { readonly sheet: SheetModel }) {
  const t = useTranslations('Allowance.exit');
  if (!sheet.floatStays) return null;
  if (sheet.floatAmount === null) return <p>{t('floatStays')}</p>;
  return <p>{t('floatHolds', { amount: sheet.floatAmount })}</p>;
}

function Choices({
  sheet,
  onChoose,
}: {
  readonly sheet: SheetModel;
  readonly onChoose: (choices: ExitChoices) => void;
}) {
  const t = useTranslations('Allowance.exit');
  if (sheet.happens === 'stop') return null;
  return (
    <details>
      <summary className={`${TEXT_BUTTON} cursor-pointer py-2.5`}>{t('more')}</summary>
      <Switch
        label={t('closeAccounts')}
        checked={sheet.choices.closeTokenAccounts}
        disabled={sheet.refreshing}
        onChange={(closeTokenAccounts) => {
          onChoose({ ...sheet.choices, closeTokenAccounts });
        }}
      />
      <Switch
        label={t('unwrap')}
        checked={sheet.choices.unwrapSol}
        disabled={sheet.refreshing}
        onChange={(unwrapSol) => {
          onChoose({ ...sheet.choices, unwrapSol });
        }}
      />
    </details>
  );
}

function Switch({
  label,
  checked,
  disabled,
  onChange,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 items-center gap-3">
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      {label}
    </label>
  );
}

function Actions({
  sheet,
  onConfirm,
  onCancel,
}: {
  readonly sheet: SheetModel;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  const t = useTranslations('Allowance.exit');
  const canConfirm = !sheet.held;
  return (
    <div className="flex flex-col gap-3">
      {sheet.changed ? <p role="alert">{t('changed')}</p> : null}
      {sheet.feeShort ? <p role="alert">{t('feeShort')}</p> : null}
      {sheet.refreshing ? <p role="status">{t('preparing')}</p> : null}
      {sheet.offerConfirm ? (
        <button
          type="button"
          className={`${PRIMARY_BUTTON} min-h-14 text-lg aria-disabled:opacity-60`}
          aria-disabled={!canConfirm}
          onClick={() => {
            if (canConfirm) onConfirm();
          }}
        >
          {t('passkey')}
        </button>
      ) : null}
      <button type="button" className={SECONDARY_BUTTON} onClick={onCancel}>
        {t('cancel')}
      </button>
    </div>
  );
}
