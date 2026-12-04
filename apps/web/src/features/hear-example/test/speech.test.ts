import { describe, expect, it } from 'vitest';
import { pickVoice, splitSentences } from '../speech';

const local = (name: string, lang: string) => ({ name, lang, localService: true });
const remote = (name: string, lang: string) => ({ name, lang, localService: false });

describe('pickVoice', () => {
  const voices = [
    local('Samantha', 'en-US'),
    local('Rishi', 'en-IN'),
    local('Lekha', 'hi-IN'),
    local('Thomas', 'fr-FR'),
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
    expect(pickVoice([local('Samantha', 'en-US')], 'hi-IN')).toBeNull();
    expect(pickVoice([], 'en-IN')).toBeNull();
  });

  it('prefers a voice on the device to a remote one for the exact language', () => {
    const hindi = [remote('Google हिन्दी', 'hi-IN'), local('Lekha', 'hi-IN')];
    expect(pickVoice(hindi, 'hi-IN')?.name).toBe('Lekha');
  });

  it('prefers a voice on the device to a remote one in another region', () => {
    const english = [remote('Google US English', 'en-US'), local('Daniel', 'en-GB')];
    expect(pickVoice(english, 'en-IN')?.name).toBe('Daniel');
  });

  it('takes a remote voice for the exact language before a local one for another region', () => {
    const english = [local('Samantha', 'en-US'), remote('Google English India', 'en-IN')];
    expect(pickVoice(english, 'en-IN')?.name).toBe('Google English India');
  });

  it('falls back to a remote voice when the device has none', () => {
    expect(pickVoice([remote('Google हिन्दी', 'hi-IN')], 'hi-IN')?.name).toBe('Google हिन्दी');
  });

  it("matches Android's underscore tags and ignores case", () => {
    expect(pickVoice([local('Google', 'hi_IN')], 'hi-IN')?.name).toBe('Google');
    expect(pickVoice([local('Google', 'EN-in')], 'en-IN')?.name).toBe('Google');
  });

  it('does not take a language that only starts with the same letters', () => {
    expect(pickVoice([local('Hiligaynon', 'hil-PH')], 'hi-IN')).toBeNull();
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
