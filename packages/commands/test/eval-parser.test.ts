import { describe, expect, it } from 'vitest';
import { parseCommand } from '../src';
import { EVAL_RECORDS, checkTargets, runEval } from '../src/eval';

describe('the rule-based parser on the 160-command eval', async () => {
  const report = await runEval(EVAL_RECORDS, parseCommand);

  it('proposes nothing unsafe', () => {
    expect(report.unsafe.map((outcome) => outcome.record.id)).toEqual([]);
  });

  // The scores the README reports. A change to the parser that moves them must
  // update both, so the README never claims a score the parser does not get.
  it('scores what the README says, by split and by language', () => {
    expect(report.overall).toEqual({ total: 160, exact: 159, unsafe: 0, invalid: 0 });
    expect(report.bySplit).toEqual({
      dev: { total: 115, exact: 115, unsafe: 0, invalid: 0 },
      holdout: { total: 45, exact: 44, unsafe: 0, invalid: 0 },
    });
    expect(report.byLang).toEqual({
      hi: { total: 24, exact: 24, unsafe: 0, invalid: 0 },
      hinglish: { total: 106, exact: 105, unsafe: 0, invalid: 0 },
      en: { total: 30, exact: 30, unsafe: 0, invalid: 0 },
    });
    // "Ankit ko 1 SOL bhejun ya nahi?" is labelled a question (refused); the
    // parser reads the "nahi" as a negation and cancels. Neither acts.
    expect(report.mismatches.map((outcome) => [outcome.record.id, outcome.actual])).toEqual([
      ['h-30', { type: 'cancel' }],
    ]);
  });

  it('meets the plan targets on this set', () => {
    expect(checkTargets(report)).toEqual({ met: true, problems: [] });
  });
});
