'use client';

import { TOKEN_SYMBOLS, type TokenSymbol } from '@voxsol/intents/tokens';
import { useTranslations } from 'next-intl';
import { useId, useState, type ReactNode } from 'react';
import type { CurrencyCode } from '@/features/portfolio/currencies';
import { PRIMARY_BUTTON } from '@/ui/styles';
import type { SendChoice } from './approval';
import type { PayableContact } from './command';
import { formChoice, unitsFor, type AmountUnit } from './form-choice';

const FIELD = 'flex flex-col gap-1';
const INPUT = 'min-h-11 rounded-md border border-border bg-background px-3';

interface SendFormProps {
  /** The contacts the verified book lets the user pay. */
  readonly contacts: readonly PayableContact[];
  /** The portfolio's display currency, which decides the units offered. */
  readonly currency: CurrencyCode;
  readonly onSend: (choice: SendChoice) => void;
}

function useSendForm({ contacts, currency, onSend }: SendFormProps) {
  const [contact, setContact] = useState(0);
  const [token, setToken] = useState<TokenSymbol>('USDC');
  const [value, setValue] = useState('');
  const [unit, setUnit] = useState<AmountUnit>('token');
  const [problem, setProblem] = useState(false);
  const units = unitsFor(currency, token);
  const submit = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    const offered = units.includes(unit) ? unit : 'token';
    const choice = formChoice(contacts[contact], token, value, offered);
    setProblem(choice === null);
    if (choice !== null) onSend(choice);
  };
  return {
    contact,
    setContact,
    token,
    setToken,
    value,
    setValue,
    unit,
    setUnit,
    problem,
    units,
    submit,
  };
}

type Form = ReturnType<typeof useSendForm>;

interface ContactSelectProps {
  readonly form: Form;
  readonly contacts: readonly PayableContact[];
}

function ContactSelect({ form, contacts }: ContactSelectProps) {
  const t = useTranslations('Send');
  return (
    <Select
      id={useId()}
      label={t('contactLabel')}
      value={String(form.contact)}
      onChange={(next) => {
        form.setContact(Number(next));
      }}
    >
      {contacts.map((each, index) => (
        <option key={`${each.name} ${each.address}`} value={index}>
          {each.name}
        </option>
      ))}
    </Select>
  );
}

function TokenSelect({ form }: { readonly form: Form }) {
  const t = useTranslations('Send');
  return (
    <Select
      id={useId()}
      label={t('tokenLabel')}
      value={form.token}
      onChange={(next) => {
        form.setToken(TOKEN_SYMBOLS.find((symbol) => symbol === next) ?? 'USDC');
      }}
    >
      {TOKEN_SYMBOLS.map((symbol) => (
        <option key={symbol}>{symbol}</option>
      ))}
    </Select>
  );
}

/** The amount's unit, when the display currency offers one besides the token. */
function UnitSelect({ form }: { readonly form: Form }) {
  const t = useTranslations('Send');
  const id = useId();
  if (form.units.length < 2) return null;
  const label = (each: AmountUnit) =>
    each === 'token' ? form.token : each === 'inr' ? t('unitInr') : t('unitUsd');
  return (
    <Select
      id={id}
      label={t('unitLabel')}
      value={form.unit}
      onChange={(next) => {
        form.setUnit(form.units.find((each) => each === next) ?? 'token');
      }}
    >
      {form.units.map((each) => (
        <option key={each} value={each}>
          {label(each)}
        </option>
      ))}
    </Select>
  );
}

/** The send form: a saved contact, a token, and an amount in the token or the display currency. */
export function SendForm(props: SendFormProps) {
  const t = useTranslations('Send');
  const form = useSendForm(props);
  return (
    <form
      aria-label={t('formLabel')}
      className="flex flex-col gap-3"
      onSubmit={form.submit}
      noValidate
    >
      <ContactSelect form={form} contacts={props.contacts} />
      <TokenSelect form={form} />
      <AmountField
        value={form.value}
        problem={form.problem}
        token={form.token}
        currencyOffered={form.units.length > 1}
        onChange={form.setValue}
      />
      <UnitSelect form={form} />
      <button type="submit" className={`${PRIMARY_BUTTON} self-start`}>
        {t('review')}
      </button>
    </form>
  );
}

interface AmountFieldProps {
  readonly value: string;
  readonly problem: boolean;
  readonly token: TokenSymbol;
  /** Whether a rupee or dollar unit is offered for this token: only then the hint about them. */
  readonly currencyOffered: boolean;
  readonly onChange: (value: string) => void;
}

function AmountField({ value, problem, token, currencyOffered, onChange }: AmountFieldProps) {
  const t = useTranslations('Send');
  const id = useId();
  const hint = useId();
  return (
    <div className={FIELD}>
      <label htmlFor={id}>{t('amountLabel')}</label>
      <input
        id={id}
        className={INPUT}
        inputMode="decimal"
        autoComplete="off"
        value={value}
        aria-invalid={problem}
        aria-describedby={currencyOffered ? hint : undefined}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {problem && <p role="alert">{t('amountProblem')}</p>}
      {currencyOffered && (
        <p id={hint} className="text-sm text-muted-foreground">
          {t('amountHint', { token })}
        </p>
      )}
    </div>
  );
}

interface SelectProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly children: ReactNode;
}

function Select({ id, label, value, onChange, children }: SelectProps) {
  return (
    <div className={FIELD}>
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        className={INPUT}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {children}
      </select>
    </div>
  );
}
