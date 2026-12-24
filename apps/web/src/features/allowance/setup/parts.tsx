'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, type ReactNode } from 'react';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import { SheetActions } from '../sheet-parts';

/** Who, how much, the check, and the approvals. */
const STEPS = 4;

/** Where the person is: one bar for each step, and "Step 2 of 4". */
function Progress({ step }: { readonly step: number }) {
  const t = useTranslations('Allowance.setup');
  return (
    <div className="flex items-center gap-4">
      <span aria-hidden="true" className="flex flex-1 gap-1.5">
        {Array.from({ length: STEPS }, (_, index) => (
          <span
            // The bars never reorder, so a place is a stable key.
            key={index}
            className={`h-1 flex-1 rounded-full ${index < step ? 'bg-foreground' : 'bg-muted'}`}
          />
        ))}
      </span>
      <p className="shrink-0 text-sm text-muted-foreground">
        {t('step', { step: String(step), total: String(STEPS) })}
      </p>
    </div>
  );
}

/**
 * A step's place and its heading. Focus moves to the heading as the step
 * opens: the button that opened it is gone, and a keyboard or a screen
 * reader would otherwise start again from the top of the page.
 */
export function StepHead({
  step = null,
  title,
}: {
  readonly step?: number | null;
  readonly title: string;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <div className="flex flex-col gap-4">
      {step === null ? null : <Progress step={step} />}
      <h2 ref={heading} tabIndex={-1} className="wide text-2xl leading-snug outline-none">
        {title}
      </h2>
    </div>
  );
}

/** Continue and Cancel. Continue stays where it is while it can't be pressed. */
export function NextButtons(props: {
  readonly disabled?: boolean;
  readonly onNext: () => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('Allowance.setup');
  const off = props.disabled === true;
  return (
    <SheetActions>
      <button
        type="button"
        className={`${PRIMARY_BUTTON} min-h-14 text-lg aria-disabled:opacity-60`}
        aria-disabled={off}
        onClick={() => {
          if (!off) props.onNext();
        }}
      >
        {t('continue')}
      </button>
      <button type="button" className={`${SECONDARY_BUTTON} min-h-14`} onClick={props.onClose}>
        {t('cancel')}
      </button>
    </SheetActions>
  );
}

/** A sentence beside a small picture of it. Decoration: the sentence says all of it. */
export function Point({
  icon,
  children,
}: {
  readonly icon: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <li className="flex items-center gap-4 py-3 first:pt-0 last:pb-0">
      <span
        aria-hidden="true"
        className="flex size-11 shrink-0 items-center justify-center rounded-md bg-muted [&_svg]:size-5"
      >
        {icon}
      </span>
      <span>{children}</span>
    </li>
  );
}
