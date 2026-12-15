import 'server-only';
import type { EnvSource } from '@/features/auth/public-env';

/** What the voice routes need from the environment. The key never leaves the server. */
export interface VoiceConfig {
  readonly sarvamKey: string;
}

/**
 * A Sarvam key in a shape we can send in a header: 16 to 256 visible ASCII
 * characters, so no space, line break or control character can reach the
 * request. Sarvam's documentation shows no exact format.
 */
const SARVAM_KEY = /^[\x21-\x7e]{16,256}$/;

/**
 * Voice is on only when VOICE_ENABLED is exactly "1" and a key in that shape
 * is set, both server-only. Anything else is off: every voice route answers
 * 404 as if it didn't exist, and the signed-in view shows no voice section.
 * Read per request, never at build time.
 */
export function readVoiceConfig(env: EnvSource): VoiceConfig | null {
  if (env.VOICE_ENABLED !== '1') return null;
  const sarvamKey = readSarvamKey(env);
  return sarvamKey === null ? null : { sarvamKey };
}

/** The key when it is in that shape, else null. Ask's model uses the same one (features/ask/server). */
export function readSarvamKey(env: EnvSource): string | null {
  const key = env.SARVAM_API_KEY;
  return key === undefined || !SARVAM_KEY.test(key) ? null : key;
}

/** The answer of a voice route while voice is off: the same JSON 404 as any unknown /api path. */
export function voiceOff(): Response {
  return Response.json(
    { error: 'not_found' },
    { status: 404, headers: { 'Cache-Control': 'no-store' } },
  );
}
