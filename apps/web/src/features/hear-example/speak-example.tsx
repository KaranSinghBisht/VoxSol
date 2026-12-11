'use client';

import { useTranslations } from 'next-intl';
import { SpeakerIcon, StopIcon } from '@/ui/icons';
import { useReportSpeaking } from '@/ui/speaking';
import { VOICE_BUTTON } from '@/ui/styles';
import { useDeviceVoice } from './use-device-voice';
import { useSpeaker } from './use-speaker';

const NOTE = 'text-sm text-muted-foreground';

interface SpeakExampleProps {
  /** The example's speech, one sentence each, as the server split it. */
  readonly sentences: readonly string[];
  /** The page's speech language, hi-IN or en-IN. */
  readonly tag: string;
}

/**
 * "Hear it", which becomes "Stop" while speaking, and a note that the voice
 * is the browser's, for a browser with a voice for the page's language.
 * Without one, a line says so instead of a button that does nothing; the
 * words are on screen either way. The button stays while speech is in
 * progress, even if the voice list changes, so speech can always be
 * stopped. Its new label is what a screen reader announces: a separate
 * status line would talk over the speech. The button's height is held
 * while the voices are still loading.
 */
export function SpeakExample({ sentences, tag }: SpeakExampleProps) {
  const t = useTranslations('HearExample');
  const voice = useDeviceVoice(tag);
  const speaker = useSpeaker();
  useReportSpeaking(speaker.speaking);

  if (voice.status === 'none' && !speaker.speaking) {
    return <p className={NOTE}>{t('noVoice')}</p>;
  }
  return (
    <div className="flex min-h-11 flex-col gap-2">
      {(voice.status === 'ready' || speaker.speaking) && (
        <>
          <button
            type="button"
            className={`${VOICE_BUTTON} self-start`}
            onClick={() => {
              if (speaker.speaking) speaker.stop();
              else if (voice.status === 'ready') speaker.start(sentences, voice.voiceURI, tag);
            }}
          >
            {speaker.speaking ? <StopIcon /> : <SpeakerIcon />}
            {speaker.speaking ? t('stop') : t('play')}
          </button>
          <p className={NOTE}>{t('browserVoice')}</p>
        </>
      )}
    </div>
  );
}
