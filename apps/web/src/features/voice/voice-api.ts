import * as z from 'zod';
import { callApi, type ApiCallDeps } from '@/features/auth/api-call';
import { ok, unavailable, type ApiOutcome } from '@/features/auth/api-outcome';
import { bytesToBase64 } from './base64';
import {
  SpeakAnswer,
  TranscribeAnswer,
  VOICE_ERRORS,
  VoiceStatus,
  type VoiceError,
  type VoiceLanguage,
} from './contract';
import { base64ToBytes } from './base64';
import type { WirePreview } from './wire-preview';

/**
 * A voice call's outcome for the screen: the answer, one of the routes'
 * fixed refusals, a refused session, or nothing usable. Never thrown.
 */
export type VoiceOutcome<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'refused'; readonly code: VoiceError }
  | { readonly kind: 'signed_out' }
  | { readonly kind: 'unavailable' };

/**
 * Longer than the usual 10 seconds: a 15-second recording uploads, and the
 * provider may take up to 8 seconds, before the answer comes.
 */
export const VOICE_DEADLINE_MS = 20_000;

const ErrorBody = z.object({ error: z.string() });

/** A refusal with one of the voice routes' codes, other than the session's own. */
function refusalOf(body: unknown): VoiceError | null {
  const parsed = ErrorBody.safeParse(body);
  if (!parsed.success || !Object.hasOwn(VOICE_ERRORS, parsed.data.error)) return null;
  return parsed.data.error as VoiceError;
}

function asVoiceOutcome<T>(outcome: ApiOutcome<VoiceOutcome<T>>): VoiceOutcome<T> {
  if (outcome.kind === 'ok') return outcome.value;
  return outcome.kind === 'signed-out' ? { kind: 'signed_out' } : { kind: 'unavailable' };
}

async function callVoice<T>(
  request: { readonly path: string; readonly body?: unknown; readonly signal: AbortSignal },
  read: (body: unknown) => T | null,
  deps: ApiCallDeps,
): Promise<VoiceOutcome<T>> {
  const outcome = await callApi<VoiceOutcome<T>>(
    {
      path: request.path,
      ...(request.body === undefined ? {} : { method: 'POST' as const, body: request.body }),
      signal: request.signal,
      read: (body) => {
        const value = read(body);
        return value === null ? unavailable() : ok({ kind: 'ok', value });
      },
      readError: (_status, body) => {
        const code = refusalOf(body);
        return code === null || code === 'unauthorized' ? null : ok({ kind: 'refused', code });
      },
    },
    { deadlineMs: VOICE_DEADLINE_MS, ...deps },
  );
  return asVoiceOutcome(outcome);
}

/** POST /api/voice/transcribe: one recording to what was heard and what it means. */
export function transcribeRecording(
  wav: Uint8Array,
  language: VoiceLanguage,
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<VoiceOutcome<TranscribeAnswer>> {
  return callVoice(
    { path: '/api/voice/transcribe', body: { language, audio: bytesToBase64(wav) }, signal },
    (body) => {
      const parsed = TranscribeAnswer.safeParse(body);
      return parsed.success ? parsed.data : null;
    },
    deps,
  );
}

/** POST /api/voice/speak: a preview's fields to MP3 bytes in VoxSol's AI voice. */
export function speakPreview(
  preview: WirePreview,
  language: VoiceLanguage,
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<VoiceOutcome<Uint8Array>> {
  return callVoice(
    { path: '/api/voice/speak', body: { language, preview }, signal },
    (body) => {
      const parsed = SpeakAnswer.safeParse(body);
      return parsed.success ? base64ToBytes(parsed.data.audio) : null;
    },
    deps,
  );
}

/**
 * GET /api/voice/status. Voice is on only for a 200 that says so: a 404
 * (the switch is off), any other answer, or no answer at all leaves it off,
 * and the signed-in view shows no voice section.
 */
export function fetchVoiceStatus(
  signal: AbortSignal,
  deps: ApiCallDeps,
): Promise<VoiceOutcome<VoiceStatus>> {
  return callVoice(
    { path: '/api/voice/status', signal },
    (body) => {
      const parsed = VoiceStatus.safeParse(body);
      return parsed.success ? parsed.data : null;
    },
    deps,
  );
}
