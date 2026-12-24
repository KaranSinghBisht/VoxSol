'use client';

import type { TokenSymbol } from '@voxsol/intents/tokens';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { OfferStatus } from '@/features/allowance/spend/offer-props';
import type { CurrencyCode } from '@/features/portfolio/currencies';
import { Select } from '@/ui/select/select';
import { AMOUNT_FIELD, PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import { TOKEN_OPTIONS } from '@/ui/token-options';
import type { SendChoice } from './approval';
import type { PayableContact } from './command';
import { formChoice, unitsOffered, type AmountUnit } from './form-choice';

const LABELLED = 'flex flex-col gap-1';

/** The fields as the user has them, including a contact that is no longer in the book. */
export interface SendDraft {
  readonly contact: PayableContact | null;
  readonly token: TokenSymbol;
  readonly value: string;
  readonly unit: AmountUnit;
}

interface SendFormProps {
  readonly contacts: readonly PayableContact[];
  readonly currency: CurrencyCode;
  readonly onSend: (choice: SendChoice) => void;
  /** A choice to show. Absent, the form starts empty, as a payment typed by hand. */
  readonly filled?: SendChoice | null;
  /** Kept in the unit list so a prefilled rupee amount is not rewritten as tokens. */
  readonly pinnedUnit?: AmountUnit | null;
  readonly onEdit?: (draft: SendDraft) => void;
  readonly onMissingContact?: () => void;
  /** Above the form's own button. The form does not decide whether it shows. */
  readonly allowance?: (draft: SendDraft) => ReactNode;
  /**
   * The form's own button, which pays from the main wallet: `lead` is the
   * usual "Check the transaction"; `instead` is "Pay from my main wallet",
   * under the allowance's button when that can pay; `hidden` while the
   * allowance's sheet is open or its payment has gone through.
   */
  readonly main?: MainButton;
}

export type MainButton = 'lead' | 'instead' | 'hidden';

/** Where the main wallet's button goes, from what the allowance's offer shows. Swap uses it too. */
export function mainButtonOf(status: OfferStatus): MainButton {
  if (status === 'offer') return 'instead';
  if (status === 'sheet' || status === 'settled') return 'hidden';
  return 'lead';
}

interface Fields {
  readonly contact: number;
  readonly token: TokenSymbol;
  readonly value: string;
  readonly unit: AmountUnit;
}

/** Who the form opens on: nobody, when there is more than one to pay, so nobody is paid by default. */
function contactIndex(contacts: readonly PayableContact[], filled: SendChoice | null): number {
  if (filled === null) return contacts.length === 1 ? 0 : -1;
  return contacts.findIndex(
    (each) => each.name === filled.contact.name && each.address === filled.contact.address,
  );
}

function emit(props: SendFormProps, fields: Fields): void {
  if (props.onEdit === undefined) return;
  const units = unitsOffered(props.currency, fields.token, props.pinnedUnit ?? null);
  const unit = units.includes(fields.unit) ? fields.unit : 'token';
  props.onEdit({
    contact: props.contacts[fields.contact] ?? null,
    token: fields.token,
    value: fields.value.trim(),
    unit,
  });
}

function useSendForm(props: SendFormProps) {
  const filled = props.filled ?? null;
  const [contact, setContact] = useState(() => contactIndex(props.contacts, filled));
  const [token, setToken] = useState<TokenSymbol>(filled?.token ?? 'USDC');
  const [value, setValue] = useState(filled?.amount.value ?? '');
  const [unit, setUnit] = useState<AmountUnit>(filled?.amount.unit ?? 'token');
  const [problem, setProblem] = useState<'contact' | 'amount' | null>(null);
  const units = unitsOffered(props.currency, token, props.pinnedUnit ?? null);
  const fields = { contact, token, value, unit };
  const submit = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    const offered = units.includes(unit) ? unit : 'token';
    const choice = formChoice(props.contacts[contact], token, value, offered);
    if (choice !== null) props.onSend(choice);
    const missing = props.contacts[contact] === undefined ? 'contact' : 'amount';
    setProblem(choice === null ? missing : null);
  };
  return {
    contact,
    token,
    value,
    unit,
    problem,
    units,
    fields,
    setContact,
    setToken,
    setValue,
    setUnit,
    submit,
    props,
  };
}

type Form = ReturnType<typeof useSendForm>;

function bind(form: Form) {
  return {
    ...form,
    setContact: (next: number) => {
      form.setContact(next);
      emit(form.props, { ...form.fields, contact: next });
    },
    setToken: (next: TokenSymbol) => {
      form.setToken(next);
      emit(form.props, { ...form.fields, token: next });
    },
    setValue: (next: string) => {
      form.setValue(next);
      emit(form.props, { ...form.fields, value: next });
    },
    setUnit: (next: AmountUnit) => {
      form.setUnit(next);
      emit(form.props, { ...form.fields, unit: next });
    },
  };
}

interface ContactSelectProps {
  readonly form: ReturnType<typeof bind>;
  readonly contacts: readonly PayableContact[];
}

function ContactSelect({ form, contacts }: ContactSelectProps) {
  const t = useTranslations('Send');
  return (
    <div className="flex flex-col gap-1">
      <Labelled label={t('contactLabel')}>
        {(id) => (
          <Select
            id={id}
            label={t('contactLabel')}
            placeholder={t('contactPlaceholder')}
            value={form.contact < 0 ? '' : String(form.contact)}
            options={contacts.map((each, index) => ({ value: String(index), label: each.name }))}
            onChange={(next) => {
              form.setContact(Number(next));
            }}
          />
        )}
      </Labelled>
      {form.contact < 0 && form.problem === 'contact' && <p role="alert">{t('contactProblem')}</p>}
    </div>
  );
}

function TokenSelect({ form }: { readonly form: ReturnType<typeof bind> }) {
  const t = useTranslations('Send');
  return (
    <Labelled label={t('tokenLabel')}>
      {(id) => (
        <Select
          id={id}
          label={t('tokenLabel')}
          value={form.token}
          options={TOKEN_OPTIONS}
          onChange={form.setToken}
        />
      )}
    </Labelled>
  );
}

/** The amount's unit, when the display currency offers one besides the token. */
function UnitSelect({ form }: { readonly form: ReturnType<typeof bind> }) {
  const t = useTranslations('Send');
  if (form.units.length < 2) return null;
  const label = (each: AmountUnit) =>
    each === 'token' ? form.token : each === 'inr' ? t('unitInr') : t('unitUsd');
  return (
    <Labelled label={t('unitLabel')}>
      {(id) => (
        <Select
          id={id}
          label={t('unitLabel')}
          look="tall"
          align="end"
          value={form.unit}
          options={form.units.map((each) => ({ value: each, label: label(each) }))}
          onChange={form.setUnit}
        />
      )}
    </Labelled>
  );
}

/** The send form: a saved contact, a token, and an amount in the token or the display currency. */
export function SendForm(props: SendFormProps) {
  const t = useTranslations('Send');
  const form = bind(useSendForm(props));
  useMissingContact((props.filled ?? null) !== null && form.contact < 0, props.onMissingContact);
  return (
    <form
      aria-label={t('formLabel')}
      className="flex flex-col gap-3"
      onSubmit={form.submit}
      noValidate
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <ContactSelect form={form} contacts={props.contacts} />
        <TokenSelect form={form} />
      </div>
      <AmountRow form={form} />
      {props.allowance?.(formDraft(props, form))}
      <MainSubmit main={props.main ?? 'lead'} />
    </form>
  );
}

function MainSubmit({ main }: { readonly main: MainButton }) {
  const t = useTranslations('Send');
  if (main === 'hidden') return null;
  return (
    <button type="submit" className={main === 'lead' ? PRIMARY_BUTTON : SECONDARY_BUTTON}>
      {t(main === 'lead' ? 'review' : 'payMain')}
    </button>
  );
}

function formDraft(props: SendFormProps, form: ReturnType<typeof bind>): SendDraft {
  const unit = form.units.includes(form.unit) ? form.unit : 'token';
  return {
    contact: props.contacts[form.contact] ?? null,
    token: form.token,
    value: form.value.trim(),
    unit,
  };
}

/** Tells the parent once when a prefilled contact is no longer one this form can pay. */
function useMissingContact(missing: boolean, onMissing: (() => void) | undefined): void {
  const sent = useRef(false);
  useEffect(() => {
    if (!missing || sent.current || onMissing === undefined) return;
    sent.current = true;
    onMissing();
  }, [missing, onMissing]);
}

/** The amount and its unit side by side, and what there is to say about them under both. */
function AmountRow({ form }: { readonly form: ReturnType<typeof bind> }) {
  const t = useTranslations('Send');
  const hint = useId();
  const problem = form.problem === 'amount';
  // Only where a rupee or dollar unit is offered is there anything to say about one.
  const hinted = form.units.length > 1;
  return (
    <div className={LABELLED}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <AmountField
            value={form.value}
            problem={problem}
            hint={hinted ? hint : undefined}
            onChange={form.setValue}
          />
        </div>
        <UnitSelect form={form} />
      </div>
      {problem && <p role="alert">{t('amountProblem')}</p>}
      {hinted && (
        <p id={hint} className="text-sm text-muted-foreground">
          {t('amountHint', { token: form.token })}
        </p>
      )}
    </div>
  );
}

interface AmountFieldProps {
  readonly value: string;
  readonly problem: boolean;
  /** The element that says more about it, if there is one. */
  readonly hint: string | undefined;
  readonly onChange: (value: string) => void;
}

function AmountField({ value, problem, hint, onChange }: AmountFieldProps) {
  const t = useTranslations('Send');
  const id = useId();
  return (
    <div className={LABELLED}>
      <label htmlFor={id}>{t('amountLabel')}</label>
      <input
        id={id}
        className={AMOUNT_FIELD}
        inputMode="decimal"
        autoComplete="off"
        placeholder="0.00"
        value={value}
        aria-invalid={problem}
        aria-describedby={hint}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </div>
  );
}

/** A drop-down list under its visible name. */
function Labelled(props: { readonly label: string; readonly children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className={LABELLED}>
      <label htmlFor={id}>{props.label}</label>
      {props.children(id)}
    </div>
  );
}
