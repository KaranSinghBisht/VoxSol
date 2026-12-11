import 'server-only';
import type { EnvSource } from '@/features/auth/public-env';

/**
 * The operator's pause. Exactly `1`, read when the request arrives, never
 * at startup: a process that has already started picks the new value up.
 */
export function aiPausedByApp(env: EnvSource): boolean {
  return env.AI_PAUSED === '1';
}
