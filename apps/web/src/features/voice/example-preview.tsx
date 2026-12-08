'use client';

import { describeBalanceDiff } from '@voxsol/spoken-preview';
import { useLocale, useTranslations } from 'next-intl';
import { SpeakExample } from '@/features/hear-example/speak-example';
import { SPEECH_LANG, splitSentences } from '@/features/hear-example/speech';
import { SAMPLE_SWAP } from './sample-swap';
import { fromWirePreview } from './wire-preview';

const NOTE = 'text-sm text-muted-foreground';

/**
 * The voice section's example preview, read by the browser's own voice as
 * the home page's example is: it never reaches Sarvam, costs nothing and
 * never counts against the user's day, however often it is tapped. VoxSol's
 * AI voice (AiVoicePlayer) reads real previews only.
 */
export function ExamplePreview() {
  const t = useTranslations('Voice');
  const locale = useLocale();
  const diff = fromWirePreview(SAMPLE_SWAP);
  return (
    <>
      <h3 className="mt-2 font-semibold">{t('example.title')}</h3>
      <p className={NOTE}>{t('example.note')}</p>
      <p>{describeBalanceDiff(diff, locale, 'text')}</p>
      <SpeakExample
        sentences={splitSentences(describeBalanceDiff(diff, locale, 'speech'))}
        tag={SPEECH_LANG[locale]}
      />
    </>
  );
}
