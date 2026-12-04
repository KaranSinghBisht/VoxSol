import { describe, expect, it } from 'vitest';
import { pickVoice, SPEECH_LANG, splitSentences } from '../speech';

const voice = (name: string, lang: string) => ({ name, lang });

describe('SPEECH_LANG', () => {
  it('speaks Hindi pages in hi-IN and English pages in en-IN', () => {
    expect(SPEECH_LANG).toEqual({ en: 'en-IN', hi: 'hi-IN' });
  });
});

describe('pickVoice', () => {
  const voices = [
    voice('Samantha', 'en-US'),
    voice('Rishi', 'en-IN'),
    voice('Lekha', 'hi-IN'),
    voice('Thomas', 'fr-FR'),
  ];

  it('prefers the exact language and region', () => {
    expect(pickVoice(voices, 'en-IN')?.name).toBe('Rishi');
    expect(pickVoice(voices, 'hi-IN')?.name).toBe('Lekha');
  });

  it('falls back to the same language in another region', () => {
    const withoutIndianEnglish = voices.filter((candidate) => candidate.name !== 'Rishi');
    expect(pickVoice(withoutIndianEnglish, 'en-IN')?.name).toBe('Samantha');
  });

  it('returns null when no voice speaks the language', () => {
    expect(pickVoice([voice('Samantha', 'en-US')], 'hi-IN')).toBeNull();
    expect(pickVoice([], 'en-IN')).toBeNull();
  });

  it("matches Android's underscore tags and ignores case", () => {
    expect(pickVoice([voice('Google', 'hi_IN')], 'hi-IN')?.name).toBe('Google');
    expect(pickVoice([voice('Google', 'EN-in')], 'en-IN')?.name).toBe('Google');
  });

  it('does not take a language that only starts with the same letters', () => {
    expect(pickVoice([voice('Hiligaynon', 'hil-PH')], 'hi-IN')).toBeNull();
  });
});

describe('splitSentences', () => {
  it('splits English speech into sentences', () => {
    expect(
      splitSentences('You send one point five U S D C, to Mummy. Network fee, about eight paise.'),
    ).toEqual(['You send one point five U S D C, to Mummy.', 'Network fee, about eight paise.']);
  });

  it('splits Hindi speech at the danda', () => {
    expect(splitSentences('आप Mummy को भेजेंगे। नेटवर्क फ़ीस लगेगी।')).toEqual([
      'आप Mummy को भेजेंगे।',
      'नेटवर्क फ़ीस लगेगी।',
    ]);
  });

  it('keeps a single sentence whole and drops empty pieces', () => {
    expect(splitSentences('  No tokens leave or arrive.  ')).toEqual([
      'No tokens leave or arrive.',
    ]);
  });
});
