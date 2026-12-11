import { ROOT_REFUSALS } from '@voxsol/allowance';
import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { EXIT_CODES } from '../exit/exit-sentences';

const DASH = '\u2014';

function sentences(codes: Record<string, string>, language: string): void {
  expect(Object.keys(codes).sort(), language).toEqual(Object.keys(EXIT_CODES).sort());
  for (const [code, sentence] of Object.entries(codes)) {
    expect(sentence.length, code).toBeGreaterThan(0);
    expect(sentence, code).not.toContain(DASH);
  }
}

describe('exit refusal sentences', () => {
  it('gives every gate and submit code a sentence in English and Hindi', () => {
    sentences(en.Allowance.exit.codes, 'en');
    sentences(hi.Allowance.exit.codes, 'hi');
    for (const code of ROOT_REFUSALS) expect(code in EXIT_CODES).toBe(true);
  });
});
