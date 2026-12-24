import 'server-only';
import { readCapped } from '@/features/chain/read-capped';
import type { VoiceLanguage } from '../contract';
import { MAX_SPEECH_LENGTH } from '../limits';
import {
  MAX_SPEECH_ANSWER_BYTES,
  MAX_TRANSCRIPT_ANSWER_BYTES,
  readSpeechAnswer,
  readTranscriptAnswer,
} from './sarvam-answers';
import type { VoiceConfig } from './voice-config';

/**
 * Sarvam's REST API, from its documentation on 8 Dec 2026: the key in the
 * `api-subscription-key` header, speech to text as multipart form data
 * (https://docs.sarvam.ai/api-reference-docs/speech-to-text/transcribe),
 * text to speech as JSON (.../text-to-speech/convert). Server only: the key
 * is read from the environment and sent in that header, never in a URL,
 * never logged.
 */
export const SARVAM_STT_URL = 'https://api.sarvam.ai/speech-to-text';
export const SARVAM_TTS_URL = 'https://api.sarvam.ai/text-to-speech';

export const STT_MODEL = 'saaras:v4';
/**
 * How Saaras writes what it hears, by the page's language, chosen by what it
 * made of spoken commands on 24 Dec 2026 (README.md, "Which mode"). Never
 * `codemix`: it wrote "$500" for one in five spoken "पांच सौ रुपये", 90
 * times the money. `translit` writes Hindi in Latin letters and leaves
 * numbers and currencies as the words that were said.
 */
export const STT_MODES: Readonly<Record<VoiceLanguage, 'translit' | 'transcribe'>> = {
  hi: 'translit',
  en: 'transcribe',
};
/**
 * Words to bias recognition towards: the beta's tokens only (at most 50 are
 * taken, each up to 64 characters). Not our own name, which it then heard in
 * place of "सोल". Never the user's contact names: they stay with us.
 */
export const KEYTERMS = ['SOL', 'Solana', 'USDC', 'USDT'] as const;
/** Bulbul v4 Flash, and one voice (Ishita) in both languages. */
export const TTS_MODEL = 'bulbul:v4-flash';
export const SPEAKERS: Readonly<Record<VoiceLanguage, string>> = {
  hi: 'ishita_hi_banking',
  en: 'ishita_en_customer',
};
export const LANGUAGE_CODES: Readonly<Record<VoiceLanguage, string>> = {
  hi: 'hi-IN',
  en: 'en-IN',
};
/** How long one call to Sarvam may take before we give up on it. */
export const PROVIDER_TIMEOUT_MS = 8_000;

/**
 * Why a call gave nothing usable, as one fixed word for the log:
 * - timeout, network: no answer, or it stopped midway;
 * - refused: a 4xx other than 429 (a bad request, the key, the credit, a missing resource);
 * - rate_limited: 429, Sarvam's rate or quota;
 * - upstream: a 5xx;
 * - malformed: a 200 we don't take (shape, size, an empty or foreign audio).
 */
export type ProviderFailure =
  'timeout' | 'network' | 'refused' | 'rate_limited' | 'upstream' | 'malformed';

/**
 * A call's result. `billed` says whether the call may have cost money. Only
 * answers that cannot have been billed say false: the key refused (401,
 * 403), the credit spent (402) or the rate passed (429), each turned away
 * before any audio or text is processed. Every other failure may have been
 * billed, a 400 or a 422 included (Sarvam's pricing does not say whether a
 * request that fails on its content is charged, and the audio is the
 * caller's to choose), so the spend guard keeps its reservation for it.
 */
export type ProviderResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: ProviderFailure; readonly billed: boolean };

/** The two calls the voice routes make. Tests pass a fake; a model or a fallback provider can too. */
export interface SpeechProvider {
  readonly transcribe: (
    wav: Uint8Array,
    language: VoiceLanguage,
    signal: AbortSignal,
  ) => Promise<ProviderResult<string>>;
  readonly speak: (
    text: string,
    language: VoiceLanguage,
    signal: AbortSignal,
  ) => Promise<ProviderResult<Uint8Array>>;
}

function failed(failure: ProviderFailure, billed: boolean): ProviderResult<never> {
  return { ok: false, failure, billed };
}

/** Statuses Sarvam answers before it looks at the request's content: never billed. */
const NOT_BILLED: ReadonlySet<number> = new Set([401, 402, 403, 429]);

/** A failed status as a fixed failure; its body is never read. */
function statusFailure(status: number): ProviderResult<never> {
  if (status === 429) return failed('rate_limited', false);
  if (status >= 400 && status < 500) return failed('refused', !NOT_BILLED.has(status));
  return failed('upstream', true);
}

/** What a thrown fetch or body read means: our timeout or the caller's abort, or the network. */
function thrownFailure(error: unknown): ProviderResult<never> {
  const aborted =
    error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
  return failed(aborted ? 'timeout' : 'network', true);
}

/** Posts one request and reads a capped answer with `read`, every failure a fixed result. Ask's model uses it too. */
export async function exchange<T>(
  fetchImpl: typeof fetch,
  request: { readonly url: string; readonly init: RequestInit; readonly maxBytes: number },
  read: (text: string) => T | null,
  signal: AbortSignal,
  timeoutMs: number = PROVIDER_TIMEOUT_MS,
): Promise<ProviderResult<T>> {
  const stop = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  try {
    const response = await fetchImpl(request.url, {
      ...request.init,
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: stop,
    });
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined);
      return statusFailure(response.status);
    }
    const text = await readCapped(response, request.maxBytes);
    const value = text === null ? null : read(text);
    return value === null ? failed('malformed', true) : { ok: true, value };
  } catch (error) {
    return thrownFailure(error);
  }
}

/** The transcription request: the WAV as a file, and the model, mode, language and key terms. */
function transcribeForm(wav: Uint8Array, language: VoiceLanguage): FormData {
  const form = new FormData();
  form.append('file', new Blob([wav.slice()], { type: 'audio/wav' }), 'command.wav');
  form.append('model', STT_MODEL);
  form.append('mode', STT_MODES[language]);
  form.append('language_code', LANGUAGE_CODES[language]);
  form.append('keyterms', JSON.stringify(KEYTERMS));
  return form;
}

/** The speech request: our sentence, the voice, and MP3 out. */
function speakBody(text: string, language: VoiceLanguage): string {
  return JSON.stringify({
    text,
    language_code: LANGUAGE_CODES[language],
    model: TTS_MODEL,
    speaker: SPEAKERS[language],
    output_audio_codec: 'mp3',
  });
}

/** Sarvam as the voice routes' provider, with this deployment's key. */
export function createSarvamProvider(
  config: VoiceConfig,
  fetchImpl: typeof fetch = fetch,
): SpeechProvider {
  const key = { 'api-subscription-key': config.sarvamKey };
  return {
    transcribe: (wav, language, signal) =>
      exchange(
        fetchImpl,
        {
          url: SARVAM_STT_URL,
          init: { headers: key, body: transcribeForm(wav, language) },
          maxBytes: MAX_TRANSCRIPT_ANSWER_BYTES,
        },
        readTranscriptAnswer,
        signal,
      ),
    speak: (text, language, signal) => {
      if (text.length === 0 || text.length > MAX_SPEECH_LENGTH) {
        return Promise.resolve(failed('refused', false));
      }
      return exchange(
        fetchImpl,
        {
          url: SARVAM_TTS_URL,
          init: {
            headers: { ...key, 'content-type': 'application/json' },
            body: speakBody(text, language),
          },
          maxBytes: MAX_SPEECH_ANSWER_BYTES,
        },
        readSpeechAnswer,
        signal,
      );
    },
  };
}
