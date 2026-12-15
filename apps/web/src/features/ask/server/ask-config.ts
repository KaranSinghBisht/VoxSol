import 'server-only';
import type { EnvSource } from '@/features/auth/public-env';
import { aiPausedByApp } from '@/features/agent-requests/server/ai-paused';
import { readSarvamKey } from '@/features/voice/server/voice-config';

export interface AskConfig {
  readonly sarvamKey: string;
}

/**
 * The model behind Ask is on only when ASK_MODEL_ENABLED is exactly "1", a
 * Sarvam key is set, and the operator's pause is not. Its own switch, so
 * voice and Ask can be turned off apart. Read per request. Off, the route
 * answers 404 and Ask works by its rules alone.
 */
export function readAskConfig(env: EnvSource): AskConfig | null {
  if (env.ASK_MODEL_ENABLED !== '1' || aiPausedByApp(env)) return null;
  const sarvamKey = readSarvamKey(env);
  return sarvamKey === null ? null : { sarvamKey };
}
