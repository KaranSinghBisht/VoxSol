'use client';

import { useTranslations } from 'next-intl';
import { PRIMARY_BUTTON } from '@/ui/styles';
import { commandTarget } from './command-target';
import type { TranscribeAnswer } from './contract';
import { heardWords } from './heard-words';

interface HeardCommandProps {
  readonly answer: TranscribeAnswer;
  /** Carries the transcript to the Send form's command entry (command-handoff.ts). */
  readonly onUseInSend: (text: string) => void;
  /** Carries the transcript to the Swap section's command entry, by the same rule. */
  readonly onUseInSwap: (text: string) => void;
}

/**
 * What was heard, shown before anything else happens, then what the parser
 * understood from it. A send gets "Use in Send", a swap "Use in Swap",
 * and anything else neither: the words (never the intent) go to that
 * screen's command entry, where they are read again; nothing moves from
 * here.
 */
export function HeardCommand({ answer, onUseInSend, onUseInSwap }: HeardCommandProps) {
  const t = useTranslations('Voice');
  const reasons = useTranslations('UnknownReason');
  const words = heardWords(answer.reading);
  const understood =
    words.key === 'unknown' ? reasons(words.reason) : t(words.key, { ...words.values });
  const target = answer.withheld ? null : commandTarget(answer.reading);
  const label = target === 'send' ? t('useInSend') : target === 'swap' ? t('useInSwap') : null;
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
      {label !== null && (
        <button
          type="button"
          className={`${PRIMARY_BUTTON} self-start`}
          onClick={() => {
            if (target === 'send') onUseInSend(answer.transcript);
            else if (target === 'swap') onUseInSwap(answer.transcript);
          }}
        >
          {label}
        </button>
      )}
      {label === null && <p className="text-sm text-muted-foreground">{t('typeInstead')}</p>}
    </div>
  );
}
