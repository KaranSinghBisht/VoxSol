'use client';

import { useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { FIELD, FOCUS } from '@/ui/styles';
import { optionId, SelectList } from './select-list';
import { useSelect } from './use-select';

export interface SelectOption<T extends string> {
  readonly value: T;
  readonly label: string;
  /** Drawn before the label, on the button and in the list. Decoration. */
  readonly icon?: ReactNode;
}

interface SelectProps<T extends string> {
  /** The button's id, for the `<label htmlFor>` that names it. */
  readonly id: string;
  /** The same name, for the list. */
  readonly label: string;
  readonly value: string;
  readonly options: readonly SelectOption<T>[];
  readonly onChange: (value: T) => void;
  /** Shown on the button while the value is none of the options. */
  readonly placeholder?: string;
  /** A form's box, one as tall as the amount box beside it, or a small round one. */
  readonly look?: keyof typeof LOOKS;
  /** Which edge of the button the list lines up with. */
  readonly align?: 'start' | 'end';
}

const ROW = 'flex items-center justify-between gap-3 text-left';

const LOOKS = {
  field: `${FIELD} ${ROW}`,
  tall: `${FIELD} ${ROW} min-h-16`,
  pill: `inline-flex min-h-11 max-w-full items-center justify-between gap-2 rounded-full border border-border bg-background pr-3 pl-4 text-left text-sm font-medium ${FOCUS}`,
};

/**
 * VoxSol's own drop-down list, in place of the browser's: a button showing
 * the choice, and a list that opens beside it. Arrow keys, Home, End,
 * typing a name, Enter and Escape work as they do in a browser's list.
 */
export function Select<T extends string>(props: SelectProps<T>) {
  const { id, label, value, options, onChange, look = 'field', align = 'start' } = props;
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const selected = options.findIndex((each) => each.value === value);
  const { shown, toggle, choose, highlight, onKeyDown } = useSelect({
    trigger,
    list,
    labels: options.map((each) => each.label),
    selected,
    align,
    onChoose: (index) => {
      const chosen = options[index];
      if (chosen !== undefined && chosen.value !== value) onChange(chosen.value);
    },
  });
  return (
    <>
      <button
        ref={trigger}
        id={id}
        type="button"
        {...comboboxOf(listId, shown?.active ?? null)}
        className={LOOKS[look]}
        onClick={toggle}
        onKeyDown={onKeyDown}
      >
        <Face option={options[selected]} placeholder={props.placeholder} />
        <Chevron open={shown !== null} />
      </button>
      {shown !== null &&
        createPortal(
          <SelectList
            id={listId}
            label={label}
            options={options}
            selected={selected}
            active={shown.active}
            place={shown.place}
            listRef={list}
            onChoose={choose}
            onActive={highlight}
          />,
          document.body,
        )}
    </>
  );
}

/** What tells a screen reader the button opens a list, and which option is highlighted. */
function comboboxOf(listId: string, active: number | null) {
  return {
    role: 'combobox',
    'aria-haspopup': 'listbox',
    'aria-expanded': active !== null,
    'aria-controls': active === null ? undefined : listId,
    'aria-activedescendant': active === null ? undefined : optionId(listId, active),
  } as const;
}

/** What the button shows: the chosen option, or the placeholder in grey. */
function Face(props: {
  readonly option: SelectOption<string> | undefined;
  readonly placeholder: string | undefined;
}) {
  const { option } = props;
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      {option?.icon}
      <span className={option === undefined ? 'truncate text-muted-foreground' : 'truncate'}>
        {option?.label ?? props.placeholder}
      </span>
    </span>
  );
}

/** Points down, and up while the list is open. Decoration. */
function Chevron({ open }: { readonly open: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className={`size-4 shrink-0 text-muted-foreground motion-safe:transition-transform ${open ? 'rotate-180' : ''}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m3.5 6 4.5 4.5L12.5 6" />
    </svg>
  );
}
