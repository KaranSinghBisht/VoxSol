import type { CSSProperties, ReactNode } from 'react';
import type { PoseName } from './pose';
import type { AnchorName } from './rig';

interface PhoneSlotProps {
  readonly name: string;
  /** Which picture in public/phone stands in where the phone cannot be drawn. */
  readonly still: string;
  readonly className?: string;
  readonly children?: ReactNode;
}

/**
 * A box the 3D phone stands in. Dragging on it turns the phone. The still
 * picture is a background, so it is only fetched where it is needed.
 */
export function PhoneSlot({ name, still, className = '', children }: PhoneSlotProps) {
  return (
    <div
      data-phone-slot={name}
      style={{ '--still': `url("/phone/${still}.webp")` } as CSSProperties}
      className={`relative touch-pan-y touch-pinch-zoom bg-contain bg-center bg-no-repeat select-none group-data-[phone=off]/phone:bg-(image:--still) group-data-[phone=on]/phone:cursor-grab group-data-[phone=on]/phone:active:cursor-grabbing ${className}`}
    >
      {children}
    </div>
  );
}

interface PhoneNoteProps {
  /** The rest it belongs to, and the part it points at. */
  readonly pose: PoseName;
  readonly at: AnchorName;
  readonly side: 'left' | 'right';
  readonly title: string;
  readonly text?: string;
  /** Where it sits in the slot, such as "top-[20%]". */
  readonly className: string;
}

/**
 * A label beside the phone, with a line to the part it is about
 * (notes.ts moves the line). It repeats what the page says in full, so a
 * screen reader skips it, and it shows only while the phone rests there.
 */
export function PhoneNote({ pose, at, side, title, text, className }: PhoneNoteProps) {
  const edge = side === 'left' ? 'left-0 pe-2 text-end' : 'right-0 ps-2';
  return (
    <div
      aria-hidden="true"
      data-phone-note={pose}
      data-at={at}
      data-side={side}
      style={{ opacity: 0 }}
      className={`pointer-events-none absolute w-[5.6rem] text-[0.6875rem] leading-tight sm:w-36 sm:text-sm ${edge} ${className}`}
    >
      <p className="font-semibold">{title}</p>
      {text !== undefined && (
        <p className="mt-1 hidden leading-snug text-muted-foreground [@media(min-width:40rem)_and_(min-height:40rem)]:block">
          {text}
        </p>
      )}
      <span
        data-line
        className="absolute top-[0.6rem] block h-px origin-left bg-foreground/60 after:absolute after:end-0 after:top-1/2 after:size-1.5 after:translate-x-1/2 after:-translate-y-1/2 after:rounded-full after:bg-foreground after:content-['']"
      />
    </div>
  );
}
