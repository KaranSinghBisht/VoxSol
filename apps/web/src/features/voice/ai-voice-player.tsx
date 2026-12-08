'use client';

import { useLocale, useTranslations } from 'next-intl';
import { SECONDARY_BUTTON } from '@/ui/styles';
import { useVoicePlayback } from './use-voice';
import type { WirePreview } from './wire-preview';

const NOTE = 'text-sm text-muted-foreground';

interface AiVoicePlayerProps {
  /** The preview's structured content: the same fields the screen's sentence came from. */
  readonly preview: WirePreview;
}

/**
 * "Hear it in VoxSol's AI voice", which becomes "Stop" at once and stops
 * the sound in the same tap. The server writes the sentence from the
 * preview's fields with @voxsol/spoken-preview; the browser never sends
 * one. Always labelled as an AI voice. If voice is off, over its limit or
 * fails, a line says so and the preview's words stay on screen.
 */
export function AiVoicePlayer({ preview }: AiVoicePlayerProps) {
  const t = useTranslations('Voice');
  const language = useLocale();
  const playback = useVoicePlayback(preview, language);
  const busy = playback.state.phase === 'loading' || playback.state.phase === 'playing';
  if (playback.start === null) return <p className={NOTE}>{t('player.noAudio')}</p>;
  const start = playback.start;
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        className={`${SECONDARY_BUTTON} self-start`}
        onClick={() => {
          if (busy) playback.stop();
          else start();
        }}
      >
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
