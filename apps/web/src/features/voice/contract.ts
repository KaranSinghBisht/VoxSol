import { Intent } from '@voxsol/intents';
import * as z from 'zod';
import { KIT_ERRORS } from '@/features/auth/api-errors';
import { MAX_AUDIO_BASE64_LENGTH, MAX_TRANSCRIPT_LENGTH } from './limits';
import { WirePreview } from './wire-preview';

/**
 * The voice routes (README.md). Shared by the browser and the server: no
 * server-only import here. Every route answers 404 unless the server's
 * switch is on (server/voice-config.ts).
 */

/** The page's language: which language the user is asked to speak, and which voice speaks back. */
export const VoiceLanguage = z.enum(['en', 'hi']);
export type VoiceLanguage = z.infer<typeof VoiceLanguage>;

/** Strict base64 with padding: no line breaks, no URL alphabet. */
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** POST /api/voice/transcribe: one recording, as a 16 kHz mono 16-bit WAV in base64. */
export const TranscribeRequest = z.strictObject({
  language: VoiceLanguage,
  audio: z.string().min(1).max(MAX_AUDIO_BASE64_LENGTH).regex(BASE64),
});
export type TranscribeRequest = z.infer<typeof TranscribeRequest>;

/**
 * What was heard and what the parser made of it. `transcript` is the
 * provider's text, cleaned (never stored); it is empty and `withheld` true
 * when it held anything like an address, which is never shown or read.
 * `reading` is a typed intent or the parser's refusal, never a guess.
 */
export const TranscribeAnswer = z.strictObject({
  transcript: z.string().max(MAX_TRANSCRIPT_LENGTH),
  withheld: z.boolean(),
  reading: Intent,
  seconds: z.number().int().min(1),
});
export type TranscribeAnswer = z.infer<typeof TranscribeAnswer>;

/** POST /api/voice/speak: the structured preview the screen shows, never a sentence. */
export const SpeakRequest = z.strictObject({
  language: VoiceLanguage,
  preview: WirePreview,
});
export type SpeakRequest = z.infer<typeof SpeakRequest>;

/** The spoken preview as MP3 in base64, for the browser to decode and play. */
export const SpeakAnswer = z.strictObject({
  audio: z.string().min(1).regex(BASE64),
  format: z.literal('mp3'),
});
export type SpeakAnswer = z.infer<typeof SpeakAnswer>;

/**
 * GET /api/voice/status: voice is on (any other answer means it is off),
 * and whether the user can still use it today: `ready`, `daily_limit`
 * (this user's limit for the day is spent) or `budget_spent` (the app's
 * for the month is).
 */
export const VoiceStatus = z.strictObject({
  voice: z.literal('on'),
  state: z.enum(['ready', 'daily_limit', 'budget_spent']),
});
export type VoiceStatus = z.infer<typeof VoiceStatus>;

/**
 * The kit's codes and the voice routes' own:
 * - voice_daily_limit, voice_budget_spent: the spend guard refused the
 *   call (the user's day, or the app's month); the wallet works by typing;
 * - audio_invalid: not a WAV the route takes, too short or too long;
 * - preview_invalid: a preview the server can't rebuild into a sentence
 *   (an unknown token, a contact not in the user's book, too long);
 * - name_unspoken: a saved contact's name the voice doesn't read (sentence
 *   punctuation, or more than four words: server/spoken-name.ts);
 * - transcription_failed, speech_failed: the provider gave no usable answer.
 */
export const VOICE_ERRORS = {
  ...KIT_ERRORS,
  voice_daily_limit: 429,
  voice_budget_spent: 429,
  audio_invalid: 422,
  preview_invalid: 422,
  name_unspoken: 422,
  transcription_failed: 502,
  speech_failed: 502,
} as const;
export type VoiceError = keyof typeof VOICE_ERRORS;
