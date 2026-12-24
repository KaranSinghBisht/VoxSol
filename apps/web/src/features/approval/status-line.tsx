'use client';

import { useEffect, useRef } from 'react';
import { SECONDARY_BUTTON } from '@/ui/styles';

export interface Action {
  readonly label: string;
  readonly run: () => void;
}

interface StatusLineProps {
  readonly text: string;
  /** The payment or swap the line is about, when this screen knows it. */
  readonly about?: string | null;
  /** It went wrong, or nobody could confirm it: said at once by a screen reader. */
  readonly alert?: boolean;
  readonly actions?: readonly Action[];
}

/**
 * A line on how a payment or a swap stands, and what the user can do about
 * it. It takes the focus when it appears, so after the sheet closes the
 * keyboard and a screen reader carry on from what happened. One that went
 * through on this device gets the tick instead (ending.tsx).
 */
export function StatusLine({ text, about = null, alert = false, actions = [] }: StatusLineProps) {
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    line.current?.focus();
  }, []);
  return (
    <div className="flex flex-col gap-3">
      <p
        role={alert ? 'alert' : 'status'}
        ref={line}
        tabIndex={-1}
        className="flex flex-col gap-1 outline-none"
      >
        {about !== null && <strong className="text-lg wrap-anywhere">{about}</strong>}{' '}
        <span>{text}</span>
      </p>
      {actions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {actions.map((action) => (
            <ActionButton key={action.label} action={action} />
          ))}
        </div>
      )}
    </div>
  );
}

export function ActionButton({ action }: { readonly action: Action }) {
  return (
    <button type="button" className={SECONDARY_BUTTON} onClick={action.run}>
      {action.label}
    </button>
  );
}
