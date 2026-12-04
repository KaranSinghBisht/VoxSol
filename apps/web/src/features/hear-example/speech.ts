import type { Locale } from 'next-intl';

/** The language tag the example is spoken in on each page: Indian English, Hindi. */
export const SPEECH_LANG: Readonly<Record<Locale, string>> = { en: 'en-IN', hi: 'hi-IN' };

/** The part of a SpeechSynthesisVoice the choice reads, so tests can pass plain objects. */
export interface VoiceLike {
  readonly lang: string;
  /** False for a remote voice, such as Chrome's "Google हिन्दी", which sends the text to its provider. */
  readonly localService: boolean;
}

/**
 * The voice to speak `tag` with: one for that exact language and region,
 * else one for the same language in another region (an en-US voice for
 * en-IN), else null. Within each, a voice on the device comes before a
 * remote one, which is used only when there is no local voice for it.
 * Tags are compared without case, and Android's underscore form (hi_IN)
 * counts as hi-IN.
 */
export function pickVoice<V extends VoiceLike>(voices: readonly V[], tag: string): V | null {
  const wanted = normalizeTag(tag);
  const language = languageOf(wanted);
  return (
    preferLocal(voices.filter((voice) => normalizeTag(voice.lang) === wanted)) ??
    preferLocal(voices.filter((voice) => languageOf(normalizeTag(voice.lang)) === language))
  );
}

function preferLocal<V extends VoiceLike>(voices: readonly V[]): V | null {
  return voices.find((voice) => voice.localService) ?? voices[0] ?? null;
}

/**
 * Speech split into sentences, one utterance each: Chrome's network voices
 * stop partway through a long utterance. English sentences end in ".", "?"
 * or "!", Hindi ones in "।". Speech text has no digits, so no decimal point
 * can split a number.
 */
export function splitSentences(speech: string): string[] {
  return speech
    .split(/(?<=[.?!।])\s+/u)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

function normalizeTag(tag: string): string {
  return tag.replaceAll('_', '-').toLowerCase();
}

function languageOf(tag: string): string {
  return tag.split('-')[0] ?? tag;
}
