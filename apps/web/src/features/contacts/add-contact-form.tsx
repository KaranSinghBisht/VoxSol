'use client';

import { useTranslations } from 'next-intl';
import { useId, type Dispatch, type InputHTMLAttributes } from 'react';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import type { AddContactEvent, AddContactState, Draft } from './add-contact-flow';

type Editing = Extract<AddContactState, { phase: 'editing' }>;

interface AddContactFormProps {
  readonly state: Editing;
  readonly dispatch: Dispatch<AddContactEvent>;
  readonly onReview: () => void;
}

const INPUT =
  'min-h-11 rounded-lg border border-border bg-background px-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** The name field: autofill off, since a saved form value is no name the user chose now. */
const NAME_INPUT: InputHTMLAttributes<HTMLInputElement> = { autoComplete: 'off', maxLength: 128 };

/** The address field: nothing that could guess, correct or capitalize an address. */
const ADDRESS_INPUT: InputHTMLAttributes<HTMLInputElement> = {
  autoComplete: 'off',
  autoCorrect: 'off',
  autoCapitalize: 'none',
  spellCheck: false,
  maxLength: 64,
  className: 'font-mono',
};

/**
 * A name and a pasted address. Addresses are pasted or scanned, never
 * dictated (PLAN.md section 3), and the field offers nothing that could
 * guess or change one.
 */
export function AddContactForm({ state, dispatch, onReview }: AddContactFormProps) {
  const t = useTranslations('Contacts');
  const edit = (field: keyof Draft) => (value: string) => {
    dispatch({ type: 'edit', field, value });
  };
  const { nameProblem, addressProblem } = state;
  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        onReview();
      }}
    >
      <h3 className="font-semibold">{t('addTitle')}</h3>
      <Field
        label={t('nameLabel')}
        hint={t('nameHint')}
        problem={nameProblem === null ? null : t(`nameProblems.${nameProblem}`)}
        value={state.draft.name}
        onChange={edit('name')}
        input={NAME_INPUT}
      />
      <Field
        label={t('addressLabel')}
        hint={t('addressHint')}
        problem={addressProblem === null ? null : t(`addressProblems.${addressProblem}`)}
        value={state.draft.address}
        onChange={edit('address')}
        input={ADDRESS_INPUT}
      />
      <FormButtons
        onCancel={() => {
          dispatch({ type: 'close' });
        }}
      />
    </form>
  );
}

function FormButtons({ onCancel }: { readonly onCancel: () => void }) {
  const t = useTranslations('Contacts');
  return (
    <div className="flex flex-wrap gap-3">
      <button type="submit" className={PRIMARY_BUTTON}>
        {t('review')}
      </button>
      <button type="button" className={SECONDARY_BUTTON} onClick={onCancel}>
        {t('cancel')}
      </button>
    </div>
  );
}

interface FieldProps {
  readonly label: string;
  readonly hint: string;
  readonly problem: string | null;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly input: InputHTMLAttributes<HTMLInputElement>;
}

/** A labelled text input, described by its hint and, when there is one, its problem. */
function Field({ label, hint, problem, value, onChange, input }: FieldProps) {
  const id = useId();
  const described = problem === null ? `${id}-hint` : `${id}-hint ${id}-problem`;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <p id={`${id}-hint`} className="text-sm text-muted-foreground">
        {hint}
      </p>
      <input
        {...input}
        id={id}
        type="text"
        className={`${INPUT} ${input.className ?? ''}`}
        value={value}
        aria-invalid={problem !== null}
        aria-describedby={described}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {problem !== null && (
        <p id={`${id}-problem`} role="alert" className="text-sm">
          {problem}
        </p>
      )}
    </div>
  );
}
