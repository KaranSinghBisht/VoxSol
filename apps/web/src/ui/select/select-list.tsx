import type { CSSProperties, RefObject } from 'react';
import type { SelectOption } from './select';
import type { Placement } from './select-place';

interface SelectListProps<T extends string> {
  readonly id: string;
  readonly label: string;
  readonly options: readonly SelectOption<T>[];
  readonly selected: number;
  readonly active: number;
  readonly place: Placement;
  readonly listRef: RefObject<HTMLUListElement | null>;
  readonly onChoose: (index: number) => void;
  readonly onActive: (index: number) => void;
}

const LIST =
  'on-dark fixed z-50 flex flex-col overflow-y-auto overscroll-contain rounded-xl border border-border p-1.5 shadow-[0_18px_48px_-12px_rgb(0_0_0/0.55)] motion-safe:animate-[select-in_0.14s_ease-out]';

const OPTION =
  'flex h-11 shrink-0 cursor-default items-center gap-3 rounded-lg px-3 text-sm data-[active=true]:bg-muted aria-selected:font-medium';

/** The id of one option, which the button names as the highlighted one. */
export function optionId(listId: string, index: number): string {
  return `${listId}-${String(index)}`;
}

function styleOf(place: Placement): CSSProperties {
  return {
    top: place.top ?? undefined,
    bottom: place.bottom ?? undefined,
    left: place.left ?? undefined,
    right: place.right ?? undefined,
    minWidth: place.minWidth,
    maxWidth: place.maxWidth,
    maxHeight: place.maxHeight,
  };
}

/**
 * The open list, drawn on top of the page so no card can cut it off. It is
 * always a black panel, like the check before a payment.
 */
export function SelectList<T extends string>({
  id,
  label,
  options,
  selected,
  active,
  place,
  listRef,
  onChoose,
  onActive,
}: SelectListProps<T>) {
  return (
    <ul
      ref={listRef}
      id={id}
      role="listbox"
      aria-label={label}
      className={LIST}
      style={styleOf(place)}
      // A press here must not take focus from the button, which holds the keys.
      onPointerDown={(event) => {
        event.preventDefault();
      }}
    >
      {options.map((option, index) => (
        <li
          key={option.value}
          id={optionId(id, index)}
          role="option"
          aria-selected={index === selected}
          data-active={index === active}
          className={OPTION}
          onClick={() => {
            onChoose(index);
          }}
          onPointerMove={() => {
            if (index !== active) onActive(index);
          }}
        >
          {option.icon}
          <span className="min-w-0 flex-1 truncate">{option.label}</span>
          {index === selected && <Tick />}
        </li>
      ))}
    </ul>
  );
}

/** Marks the chosen option, beside its bolder name. Decoration. */
function Tick() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className="size-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m3 8.5 3.2 3.2L13 4.8" />
    </svg>
  );
}
