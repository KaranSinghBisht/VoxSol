'use client';

import { useTranslations } from 'next-intl';
import { AskHeard } from '@/features/ask/ask-heard';
import type { AskPlace } from '@/features/ask/ask-outcome';
import type { TranscribeAnswer } from './contract';

/**
 * What was heard, shown before anything else happens, then what comes of
 * it: the words go through Ask exactly as if they had been typed
 * (features/ask/ask-heard.tsx), so a payment or a swap is checked and
 * approved right here. Words holding anything like an address go nowhere.
 */
export function HeardCommand({
  answer,
  place,
}: {
  readonly answer: TranscribeAnswer;
  readonly place: AskPlace;
}) {
  const t = useTranslations('Voice');
  const usable = !answer.withheld && answer.transcript !== '';
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2" role="status">
        <p className="text-muted-foreground">{t('heard')}</p>
        {answer.withheld ? (
          <p>{t('withheld')}</p>
        ) : (
          <blockquote className="text-2xl leading-snug font-semibold wrap-anywhere [&:lang(hi)]:leading-normal">
            {usable ? answer.transcript : t('nothingHeard')}
          </blockquote>
        )}
      </div>
      {usable ? (
        <AskHeard {...place} said={answer.transcript} />
      ) : (
        <p className="text-sm text-muted-foreground">{t('typeInstead')}</p>
      )}
    </div>
  );
}
