'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { LEGAL_LINK } from '@/features/legal/legal-link-style';
import { Link } from '@/i18n/navigation';
import { TICK_BOX } from '@/ui/styles';
import type { FirstUseBox, Ticks } from './first-use-flow';

interface FirstUseBoxesProps {
  readonly ticks: Ticks;
  /** False while signing or saving: the boxes can't change under the signature. */
  readonly enabled: boolean;
  readonly onTick: (box: FirstUseBox, ticked: boolean) => void;
}

/** The three statements, each a checkbox; the documents open in a new tab, so nothing here is lost. */
export function FirstUseBoxes({ ticks, enabled, onTick }: FirstUseBoxesProps) {
  const t = useTranslations('Onboarding');
  const document = (href: '/terms' | '/privacy') =>
    function DocumentLink(chunks: ReactNode) {
      return (
        <Link href={href} target="_blank" rel="noopener noreferrer" className={LEGAL_LINK}>
          {chunks}
          <span className="sr-only"> {t('newTab')}</span>
        </Link>
      );
    };
  const labels: Record<FirstUseBox, ReactNode> = {
    age: t('age'),
    terms: t.rich('terms', { link: document('/terms') }),
    privacy: t.rich('privacy', { link: document('/privacy') }),
  };

  return (
    <fieldset className="flex flex-col gap-3" disabled={!enabled}>
      <legend className="sr-only">{t('legend')}</legend>
      {(Object.keys(labels) as FirstUseBox[]).map((box) => (
        <label key={box} className="flex min-h-11 items-start gap-3">
          <input
            type="checkbox"
            className={TICK_BOX}
            checked={ticks[box]}
            onChange={(event) => {
              onTick(box, event.target.checked);
            }}
          />
          <span>{labels[box]}</span>
        </label>
      ))}
    </fieldset>
  );
}
