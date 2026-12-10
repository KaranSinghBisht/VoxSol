import type { VoiceStatus } from './contract';
import type { PlaybackState } from './playback';

/** Which of the two voices an approval sheet shows. */
export type SpeakerChoice = 'ai' | 'browser' | 'both';

/**
 * Which voice reads the preview out. The AI voice is offered only while
 * the server says voice is ready: for null, daily_limit and budget_spent
 * the sheet keeps the browser voice, so hearing the preview never gets
 * worse because voice is on. When the AI voice is offered but cannot speak
 * (no audio, or the last attempt failed), both are shown: the AI voice's
 * reason above, the browser voice below. Each speaks only on its own tap.
 */
export function chooseSpeakers(
  status: VoiceStatus | null,
  playback: { readonly state: PlaybackState; readonly hasAudio: boolean },
): SpeakerChoice {
  if (status === null || status.state !== 'ready') return 'browser';
  if (!playback.hasAudio || playback.state.phase === 'failed') return 'both';
  return 'ai';
}
