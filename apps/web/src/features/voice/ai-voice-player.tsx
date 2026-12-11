'use client';

import { useTranslations } from 'next-intl';
import { SpeakerIcon, StopIcon } from '@/ui/icons';
import { useReportSpeaking } from '@/ui/speaking';
import { VOICE_BUTTON } from '@/ui/styles';
import type { VoicePlayback } from './use-voice';

const NOTE = 'text-sm text-muted-foreground';

interface AiVoicePlayerProps {
  /** The AI voice's controller, from useVoicePlayback: what this player shows. */
  readonly playback: VoicePlayback;
}

/**
 * The AI voice's controls for one preview: "Hear it in VoxSol's AI voice",
 * which becomes "Stop" at once and stops the sound in the same tap. The
 * server writes the sentence from the preview's fields with
 * @voxsol/spoken-preview; the browser never sends one. Always labelled as
 * an AI voice. If there is no audio or the voice fails, a line says so,
 * and the caller shows the browser's own voice below.
 */
export function AiVoicePlayer({ playback }: AiVoicePlayerProps) {
  const t = useTranslations('Voice');
  const busy = playback.state.phase === 'loading' || playback.state.phase === 'playing';
  useReportSpeaking(playback.state.phase === 'playing');
  if (playback.start === null) return <p className={NOTE}>{t('player.noAudio')}</p>;
  const start = playback.start;
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        className={`${VOICE_BUTTON} self-start`}
        onClick={() => {
          if (busy) playback.stop();
          else start();
        }}
      >
        {busy ? <StopIcon /> : <SpeakerIcon />}
        {busy ? t('player.stop') : t('player.play')}
      </button>
      <p className={NOTE}>{t('aiLabel')}</p>
      {playback.state.phase === 'loading' && <p role="status">{t('player.loading')}</p>}
      {playback.state.phase === 'failed' && (
        <p role="status">{t(`player.failed.${playback.state.reason}`)}</p>
      )}
    </div>
  );
}
