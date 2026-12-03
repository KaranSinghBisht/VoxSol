'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

interface SafetyItemProps {
  readonly title: string;
  readonly why: string;
  readonly done: boolean;
  /** The action and any message under it; hidden once the item is done. */
  readonly children?: ReactNode;
}

/**
 * One row of the safety checklist: what it is, why it matters, and its action
 * or "Done". "Done" sits inside the heading, so heading navigation hears it.
 * When a row completes, Privy's dialog restores keyboard focus itself as it
 * closes, and the checklist's progress line announces the change.
 */
export function SafetyItem({ title, why, done, children }: SafetyItemProps) {
  const t = useTranslations('Safety');
  return (
    <li className="flex flex-col gap-2 rounded-md border border-border p-3">
      <h3 className="flex items-start justify-between gap-3">
        <span className="font-medium">{title}</span>
        {done && (
          <span className="shrink-0 text-sm font-medium">
            <span aria-hidden="true">✓ </span>
            {t('done')}
          </span>
        )}
      </h3>
      <p className="text-sm text-muted-foreground">{why}</p>
      {!done && children}
    </li>
  );
}
