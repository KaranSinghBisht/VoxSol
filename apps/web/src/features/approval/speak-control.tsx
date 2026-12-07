'use client';

import { useLocale } from 'next-intl';
import { SpeakExample } from '@/features/hear-example/speak-example';
import { SPEECH_LANG, splitSentences } from '@/features/hear-example/speech';

interface SpeakControlProps {
  /** A preview's words for speech (describeBalanceDiff in 'speech' mode), in the page's language. */
  readonly speech: string;
}

/**
 * "Hear it" for an approval: the preview's words read by the browser's own
 * voice, one sentence at a time, with the same controller as the home
 * page's example (start from the tap, stop on a hidden page or when the
 * sheet goes). Nothing is sent anywhere to be spoken.
 */
export function SpeakControl({ speech }: SpeakControlProps) {
  const locale = useLocale();
  return <SpeakExample sentences={splitSentences(speech)} tag={SPEECH_LANG[locale]} />;
}
