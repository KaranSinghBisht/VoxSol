'use client';

import { DecimalAmount } from '@voxsol/intents';
import { TOKEN_SYMBOLS, type TokenSymbol } from '@voxsol/intents/tokens';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { takesCurrencyAmount } from '@/features/send/rate-bands';
import { FIELD, PRIMARY_BUTTON } from '@/ui/styles';
import type { SwapChoice } from './approval';

type Unit = SwapChoice['amount']['unit'];

interface SwapFormProps {
  /** A choice a typed command read, filled into the form for the user to check first. */
  readonly filled: SwapChoice | null;
  readonly onSwap: (choice: SwapChoice) => void;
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

/**
 * The swap form: the token given, the token got, the amount and its unit.
 * Rupees and dollars are offered only for USDC and USDT given (the browser
 * converts them inside compiled bands); SOL is given by its own amount.
 * Nothing starts until the user presses Check.
 */
export function SwapForm({ filled, onSwap }: SwapFormProps) {
  const t = useTranslations('Swap');
  const [from, setFrom] = useState<TokenSymbol>(filled?.from ?? 'USDC');
  const [to, setTo] = useState<TokenSymbol>(filled?.to ?? 'SOL');
  const [value, setValue] = useState(filled?.amount.value ?? '');
  const [unit, setUnit] = useState<Unit>(filled?.amount.unit ?? 'token');
  const [problem, setProblem] = useState<string | null>(null);
  const units: readonly Unit[] = takesCurrencyAmount(from) ? ['token', 'inr', 'usd'] : ['token'];
  const shownUnit = units.includes(unit) ? unit : 'token';
  const submit = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    let found: string | null = null;
    if (from === to) found = t('sameToken');
    else if (!DecimalAmount.safeParse(value).success) found = t('amountProblem');
    setProblem(found);
    if (found === null) onSwap({ from, to, amount: { value, unit: shownUnit } });
  };
  return (
    <form aria-label={t('formLabel')} className="flex flex-col gap-3" onSubmit={submit}>
      <TokenSelect label={t('fromLabel')} value={from} onChange={setFrom} />
      <TokenSelect label={t('toLabel')} value={to} onChange={setTo} />
      <AmountFields
        from={from}
        value={value}
        unit={shownUnit}
        units={units}
        onValue={setValue}
        onUnit={setUnit}
      />
      {problem !== null && <p role="alert">{problem}</p>}
      <button type="submit" className={PRIMARY_BUTTON}>
        {t('review')}
      </button>
    </form>
  );
}
