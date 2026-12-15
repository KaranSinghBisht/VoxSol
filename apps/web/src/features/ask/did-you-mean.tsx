'use client';

import { useTranslations } from 'next-intl';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/ui/styles';
import type { AskReading } from './read-ask';

/** A model's reading of a payment or a swap, as a question. Nothing is prepared before the yes. */
export function DidYouMean({
  reading,
  onYes,
  onNo,
}: {
  readonly reading: AskReading;
  readonly onYes: () => void;
  readonly onNo: () => void;
}) {
  const t = useTranslations('Ask');
  const voice = useTranslations('Voice');
  const { words } = reading;
  if (words.key === 'unknown') return null;
  return (
    <div className="flex flex-col gap-3">
      <div role="status" className="flex flex-col gap-1">
        <p className="text-muted-foreground">{t('didYouMean')}</p>
        <p className="text-lg font-semibold">{voice(words.key, { ...words.values })}</p>
        <p className="text-sm text-muted-foreground">{t('byModel')}</p>
      </div>
      <button type="button" className={PRIMARY_BUTTON} onClick={onYes}>
        {t('yes')}
      </button>
      <button type="button" className={SECONDARY_BUTTON} onClick={onNo}>
        {t('no')}
      </button>
    </div>
  );
}
