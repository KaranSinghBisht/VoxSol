import 'server-only';
import * as z from 'zod';
import { base64ToBytes } from '../base64';
import { MAX_SPOKEN_AUDIO_BYTES, MAX_TRANSCRIPT_LENGTH } from '../limits';

/**
 * What Sarvam answers, as its API reference showed on 8 Dec 2026
 * (https://docs.sarvam.ai/api-reference-docs/speech-to-text/transcribe and
 * .../text-to-speech/convert). Only the fields we use are read; others may
 * come and are ignored. Anything else is a malformed answer.
 */

/** Speech to text: `{ request_id, transcript, language_code, ... }`. */
const TranscriptAnswer = z.object({
  transcript: z.string().max(MAX_TRANSCRIPT_LENGTH),
});

/** Text to speech: `{ request_id, audios: [base64] }`. We ask for one text, so one audio. */
const SpeechAnswer = z.object({
  audios: z.array(z.string().max(Math.ceil(MAX_SPOKEN_AUDIO_BYTES / 3) * 4)).length(1),
});

/** The longest JSON answer read for a transcript; anything longer is cancelled unread. */
export const MAX_TRANSCRIPT_ANSWER_BYTES = 64 * 1024;
/** The longest JSON answer read for speech: the audio in base64 and a little JSON. */
export const MAX_SPEECH_ANSWER_BYTES = Math.ceil(MAX_SPOKEN_AUDIO_BYTES / 3) * 4 + 4096;

function json(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    // Not JSON: a malformed answer.
    return undefined;
  }
}

/** The transcript in a 200 answer, or null when the answer isn't one. */
export function readTranscriptAnswer(text: string): string | null {
  const parsed = TranscriptAnswer.safeParse(json(text));
  return parsed.success ? parsed.data.transcript : null;
}

/**
 * Whether the bytes start as an MP3 does: an ID3 tag, or an MPEG audio
 * frame's sync bits. The browser decodes it; this only refuses something
 * plainly else (an HTML page, JSON, a WAV).
 */
export function looksLikeMp3(bytes: Uint8Array): boolean {
  const [a = 0, b = 0, c = 0] = bytes;
  const id3 = a === 0x49 && b === 0x44 && c === 0x33;
  const frame = a === 0xff && (b & 0xe0) === 0xe0;
  return id3 || frame;
}

/** The audio in a 200 answer, or null when the answer isn't one, is empty, too large or not MP3. */
export function readSpeechAnswer(text: string): Uint8Array | null {
  const parsed = SpeechAnswer.safeParse(json(text));
  if (!parsed.success) return null;
  const [encoded = ''] = parsed.data.audios;
  const bytes = base64ToBytes(encoded);
  if (bytes === null || bytes.byteLength === 0 || bytes.byteLength > MAX_SPOKEN_AUDIO_BYTES) {
    return null;
  }
  return looksLikeMp3(bytes) ? bytes : null;
}
