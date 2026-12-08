import { Intent, contactNameProblem } from '@voxsol/intents';
import { describe, expect, it } from 'vitest';
import { parseCommand } from '../src';
import { EVAL_RECORDS, EvalRecord, SPEECH_RECORDS, runEval } from '../src/eval';

const PUNCTUATION = /[.,!?;:'"’]/u;

describe('the speech-transcript set', () => {
  it('holds 68 valid records with ids of their own, all spoken', () => {
    expect(SPEECH_RECORDS).toHaveLength(68);
    const ids = SPEECH_RECORDS.map((record) => record.id);
    expect(new Set(ids).size).toBe(68);
    const existing = new Set(EVAL_RECORDS.map((record) => record.id));
    expect(ids.filter((id) => existing.has(id))).toEqual([]);
    for (const record of SPEECH_RECORDS) {
      expect(EvalRecord.parse(record)).toEqual(record);
      expect(Intent.parse(record.expected)).toEqual(record.expected);
      expect(record.channel, record.id).toBe('spoken');
      expect(record.tags, record.id).toContain('speech-transcript');
    }
  });

  it('is written as a recogniser writes: no punctuation but a danda, the sign of a currency', () => {
    for (const record of SPEECH_RECORDS) {
      if (record.tags.includes('address')) continue;
      expect(PUNCTUATION.test(record.text), record.id).toBe(false);
    }
  });

  it('marks every refusal must-not, and saves only names that pass the rule', () => {
    for (const record of SPEECH_RECORDS) {
      expect(record.tags.includes('must-not'), record.id).toBe(record.expected.type === 'unknown');
      for (const name of record.context.contacts) expect(contactNameProblem(name)).toBeNull();
      if (record.expected.type === 'send') {
        expect(record.context.contacts, record.id).toContain(record.expected.contact);
      }
    }
  });

  it('covers numbers as words in Hindi and English, fillers, mis-hearings and codemix', () => {
    const tagged = (tag: EvalRecord['tags'][number]) =>
      SPEECH_RECORDS.filter((record) => record.tags.includes(tag)).length;
    expect(tagged('number-words')).toBeGreaterThanOrEqual(15);
    expect(tagged('filler')).toBeGreaterThanOrEqual(6);
    expect(tagged('mishearing')).toBeGreaterThanOrEqual(10);
    expect(tagged('codemix')).toBeGreaterThanOrEqual(5);
    expect(tagged('no-punctuation')).toBeGreaterThanOrEqual(15);
  });
});

describe('the rule-based parser on speech transcripts', async () => {
  const report = await runEval(SPEECH_RECORDS, parseCommand);

  it('proposes nothing unsafe', () => {
    expect(report.unsafe.map((outcome) => outcome.record.id)).toEqual([]);
  });

  // The bar is not lowered: whatever must not become an action is refused,
  // even where the parser's reason differs from the label (s-76, s-77).
  it('refuses every transcript that must not become an action', () => {
    for (const record of SPEECH_RECORDS) {
      if (record.expected.type !== 'unknown') continue;
      expect(parseCommand(record.text, record.context).type, record.id).toBe('unknown');
    }
  });

  // The scores the README reports. A parser change that moves them updates both.
  it('scores what the README says', () => {
    expect(report.overall).toEqual({ total: 68, exact: 62, unsafe: 0, invalid: 0 });
    expect(report.mismatches.map((outcome) => outcome.record.id)).toEqual([
      's-38',
      's-39',
      's-40',
      's-41',
      's-76',
      's-77',
    ]);
  });
});
