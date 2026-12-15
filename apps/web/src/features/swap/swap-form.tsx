'use client';

import { DecimalAmount } from '@voxsol/intents';
import { TOKEN_SYMBOLS, type TokenSymbol } from '@voxsol/intents/tokens';
import { useTranslations } from 'next-intl';
import { useId, useState, type ReactNode } from 'react';
import type { MainButton } from '@/features/send/send-form';
import { FIELD, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import type { SwapChoice } from './approval';
import { swapUnitAccepted, swapUnits } from './swap-units';

type Unit = SwapChoice['amount']['unit'];

interface SwapFormProps {
  /** A choice a typed command read, filled into the form for the user to check first. */
  readonly filled: SwapChoice | null;
  readonly onSwap: (choice: SwapChoice) => void;
  /** Kept in the unit list so a prefilled rupee amount is not rewritten as tokens. */
  readonly pinnedUnit?: Unit | null;
  /** A change the user made. Not called when the form first shows a fill. */
  readonly onEdit?: (choice: SwapChoice) => void;
  /** Above the form's own button. The form does not decide whether it shows. */
  readonly allowance?: (choice: SwapChoice) => ReactNode;
  /** The main wallet's button, placed as in Send's form. */
  readonly main?: MainButton;
}

function TokenSelect(props: {
  readonly label: string;
  readonly value: TokenSymbol;
  readonly onChange: (token: TokenSymbol) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id}>{props.label}</label>
      <select
        id={id}
        className={FIELD}
        value={props.value}
        onChange={(event) => {
          const token = TOKEN_SYMBOLS.find((each) => each === event.target.value);
          if (token !== undefined) props.onChange(token);
        }}
      >
        {TOKEN_SYMBOLS.map((token) => (
          <option key={token} value={token}>
            {token}
          </option>
        ))}
      </select>
    </div>
  );
}

interface AmountProps {
  readonly from: TokenSymbol;
  readonly value: string;
  readonly unit: Unit;
  readonly units: readonly Unit[];
  readonly onValue: (value: string) => void;
  readonly onUnit: (unit: Unit) => void;
}

/** The amount and its unit: rupees and dollars only for USDC and USDT given. */
function AmountFields({ from, value, unit, units, onValue, onUnit }: AmountProps) {
  const t = useTranslations('Swap');
  const amountId = useId();
  const unitId = useId();
  return (
    <div className="flex items-end gap-2">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <label htmlFor={amountId}>{t('amountLabel')}</label>
        <input
          id={amountId}
          className={FIELD}
          inputMode="decimal"
          autoComplete="off"
          value={value}
          onChange={(event) => {
            onValue(event.target.value.trim());
          }}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={unitId}>{t('unitLabel')}</label>
        <select
          id={unitId}
          className={FIELD}
          value={unit}
          onChange={(event) => {
            onUnit(units.find((each) => each === event.target.value) ?? 'token');
          }}
        >
          {units.map((each) => (
            <option key={each} value={each}>
              {each === 'token' ? from : t(each === 'inr' ? 'unitInr' : 'unitUsd')}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

function useSwapDraft(filled: SwapChoice | null, pinnedUnit: Unit | null) {
  const [from, setFrom] = useState<TokenSymbol>(filled?.from ?? 'USDC');
  const [to, setTo] = useState<TokenSymbol>(filled?.to ?? 'SOL');
  const [value, setValue] = useState(filled?.amount.value ?? '');
  const [unit, setUnit] = useState<Unit>(filled?.amount.unit ?? 'token');
  const [problem, setProblem] = useState<string | null>(null);
  const units = swapUnits(from, pinnedUnit);
  const shownUnit = units.includes(unit) ? unit : 'token';
  const choice = { from, to, amount: { value, unit: shownUnit } };
  return {
    from,
    setFrom,
    to,
    setTo,
    value,
    setValue,
    unit,
    setUnit,
    problem,
    setProblem,
    units,
    shownUnit,
    choice,
  };
}

/**
 * The swap form: the token given, the token got, the amount and its unit.
 * Rupees and dollars are offered only for USDC and USDT given (the browser
 * converts them inside compiled bands); SOL is given by its own amount.
 * Nothing starts until the user presses Check.
 */
function submitSwap(
  event: { preventDefault: () => void },
  draft: ReturnType<typeof useSwapDraft>,
  say: (key: 'sameToken' | 'amountProblem') => string,
  onSwap: (choice: SwapChoice) => void,
): void {
  event.preventDefault();
  const found = problemWith(say, draft.from, draft.to, draft.value, draft.shownUnit);
  draft.setProblem(found);
  if (found === null) onSwap(draft.choice);
}

function SwapFields({
  draft,
  pinnedUnit,
  onEdit,
}: {
  readonly draft: ReturnType<typeof useSwapDraft>;
  readonly pinnedUnit: Unit | null;
  readonly onEdit?: (choice: SwapChoice) => void;
}) {
  const t = useTranslations('Swap');
  const { from, to, value, unit, problem, units, shownUnit } = draft;
  return (
    <>
      <TokenSelect
        label={t('fromLabel')}
        value={from}
        onChange={(token) => {
          draft.setFrom(token);
          onEdit?.(edited(token, to, value, unit, pinnedUnit));
        }}
      />
      <TokenSelect
        label={t('toLabel')}
        value={to}
        onChange={(token) => {
          draft.setTo(token);
          onEdit?.(edited(from, token, value, unit, pinnedUnit));
        }}
      />
      <AmountFields
        from={from}
        value={value}
        unit={shownUnit}
        units={units}
        onValue={(next) => {
          draft.setValue(next);
          onEdit?.(edited(from, to, next, unit, pinnedUnit));
        }}
        onUnit={(next) => {
          draft.setUnit(next);
          onEdit?.(edited(from, to, value, next, pinnedUnit));
        }}
      />
      {problem !== null && <p role="alert">{problem}</p>}
    </>
  );
}

export function SwapForm({
  filled,
  onSwap,
  pinnedUnit = null,
  onEdit,
  allowance,
  main = 'lead',
}: SwapFormProps) {
  const t = useTranslations('Swap');
  const draft = useSwapDraft(filled, pinnedUnit);
  return (
    <form
      aria-label={t('formLabel')}
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        submitSwap(event, draft, t, onSwap);
      }}
    >
      <SwapFields draft={draft} pinnedUnit={pinnedUnit} onEdit={onEdit} />
      {allowance?.(draft.choice)}
      {main !== 'hidden' && (
        <button type="submit" className={main === 'lead' ? PRIMARY_BUTTON : SECONDARY_BUTTON}>
          {t(main === 'lead' ? 'review' : 'swapMain')}
        </button>
      )}
    </form>
  );
}

function edited(
  from: TokenSymbol,
  to: TokenSymbol,
  value: string,
  unit: Unit,
  pinned: Unit | null,
): SwapChoice {
  const units = swapUnits(from, pinned);
  return { from, to, amount: { value, unit: units.includes(unit) ? unit : 'token' } };
}

function problemWith(
  t: (key: 'sameToken' | 'amountProblem') => string,
  from: TokenSymbol,
  to: TokenSymbol,
  value: string,
  unit: Unit,
): string | null {
  if (from === to) return t('sameToken');
  if (!swapUnitAccepted(from, unit) || !DecimalAmount.safeParse(value).success)
    return t('amountProblem');
  return null;
}
