import { describe, expect, it } from 'vitest';
import { contactNameKey, contactNameProblem, mixesScripts } from '../src/index';

/** One code point, written by number so the source shows what is tested. */
const cp = (code: number) => String.fromCodePoint(code);

describe('contactNameProblem: characters a reader cannot see', () => {
  it.each([
    ['U+1160 HANGUL JUNGSEONG FILLER', 0x1160],
    ['U+115F HANGUL CHOSEONG FILLER', 0x115f],
    ['U+3164 HANGUL FILLER', 0x3164],
    ['U+FE0F VARIATION SELECTOR-16 between letters', 0xfe0f],
    ['U+180B MONGOLIAN FREE VARIATION SELECTOR ONE', 0x180b],
    ['U+17B4 KHMER VOWEL INHERENT AQ', 0x17b4],
    ['U+2800 BRAILLE PATTERN BLANK', 0x2800],
    ['U+1680 OGHAM SPACE MARK', 0x1680],
    ['U+2028 LINE SEPARATOR', 0x2028],
    ['U+2029 PARAGRAPH SEPARATOR', 0x2029],
  ])('refuses %s inside a name', (_name, code) => {
    expect(contactNameProblem(`Mum${cp(code)}my`)).toBe('hidden_character');
  });

  it('keeps an emoji in its colour form, the one visible use of U+FE0F', () => {
    expect(contactNameProblem(`Mom ${cp(0x2764)}${cp(0xfe0f)}`)).toBeNull();
  });
});

describe('contactNameProblem: one script per name', () => {
  it.each([
    'Mummy',
    'राहुल भैया',
    'Мама',
    'Γιαγιά',
    'மாமா',
    'お母さん',
    'カーチャン',
    '王小明',
    '김민수',
    "D'Souza-Pinto",
    'Ravi 2',
  ])('accepts %s, written in one script', (name) => {
    expect(contactNameProblem(name)).toBeNull();
  });

  it.each([
    ['a Cyrillic у in Mummy', `Mumm${cp(0x0443)}`],
    ['a Greek ο in Mom', `M${cp(0x03bf)}m`],
    ['Latin with Devanagari', 'Papa जी'],
    ['Latin with Han', 'Li 王'],
    ['Hangul with Hiragana', '김お'],
  ])('refuses %s', (_case, name) => {
    expect(mixesScripts(name)).toBe(true);
    expect(contactNameProblem(name)).toBe('mixed_scripts');
  });
});

describe('contactNameKey', () => {
  it.each([
    ['Ravi Kumar', 'ravikumar'],
    ['  RAVI   KUMAR ', 'ravikumar'],
    ['Ｒａｖｉ', 'ravi'],
    ['माँ', 'माँ'],
  ])('reads %j as %j', (name, key) => {
    expect(contactNameKey(name)).toBe(key);
  });

  it.each([
    ['all Cyrillic, looking like Latin', 'Мама', 'Mama'],
    ['a Cyrillic у', `Mumm${cp(0x0443)}`, 'Mummy'],
    ['Greek capitals', 'ΤΑΧΙ', 'TAXI'],
    ['an invisible filler', `Mum${cp(0x3164)}my`, 'Mummy'],
    ['a variation selector', `Mummy${cp(0xfe0f)}`, 'Mummy'],
  ])('folds %s onto the same key', (_case, lookalike, latin) => {
    expect(contactNameKey(lookalike)).toBe(contactNameKey(latin));
  });

  it('keeps names that only look alike in other ways apart: the table is partial', () => {
    expect(contactNameKey('rn')).not.toBe(contactNameKey('m'));
  });
});
