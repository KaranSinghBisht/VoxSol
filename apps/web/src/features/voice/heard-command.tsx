'use client';

import { useTranslations } from 'next-intl';
import { PRIMARY_BUTTON } from '@/ui/styles';
import type { TranscribeAnswer } from './contract';
import { heardWords } from './heard-words';

interface HeardCommandProps {
  readonly answer: TranscribeAnswer;
  /** Carries the transcript to the Send form's command entry (command-handoff.ts). */
  readonly onUseInSend: (text: string) => void;
}

/**
 * What was heard, shown before anything else happens, then what the parser
 * understood from it. A send gets "Use in Send", which carries the words
 * (never the intent) to Send's command entry; nothing moves from here.
 */
export function HeardCommand({ answer, onUseInSend }: HeardCommandProps) {
  const t = useTranslations('Voice');
  const reasons = useTranslations('UnknownReason');
  const words = heardWords(answer.reading);
  const understood =
    words.key === 'unknown' ? reasons(words.reason) : t(words.key, { ...words.values });
  return (
    <div className="flex flex-col gap-2" role="status">
      <p className="font-semibold">{t('heard')}</p>
      {answer.withheld ? (
        <p>{t('withheld')}</p>
      ) : (
        <blockquote className="border-l-2 border-border pl-3">
          {answer.transcript === '' ? t('nothingHeard') : answer.transcript}
        </blockquote>
      )}
      <p className="font-semibold">{t('understood')}</p>
      <p>{understood}</p>
      {answer.reading.type === 'send' && !answer.withheld ? (
        <button
          type="button"
          className={`${PRIMARY_BUTTON} self-start`}
          onClick={() => {
            onUseInSend(answer.transcript);
          }}
        >
          {t('useInSend')}
        </button>
      ) : (
        <p className="text-sm text-muted-foreground">{t('typeInstead')}</p>
      )}
    </div>
  );
}
