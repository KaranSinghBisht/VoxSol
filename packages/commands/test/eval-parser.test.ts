import { describe, expect, it } from 'vitest';
import { parseCommand } from '../src';
import { EVAL_RECORDS, checkTargets, runEval } from '../src/eval';

describe('the rule-based parser on the 100-command eval', async () => {
  const report = await runEval(EVAL_RECORDS, parseCommand);

  it('proposes nothing unsafe', () => {
    expect(report.unsafe.map((outcome) => outcome.record.id)).toEqual([]);
    expect(report.overall.unsafe).toBe(0);
  });

  // The scores the README reports. A change to the parser that moves them must
  // update both, so the README never claims a score the parser does not get.
  it('scores what the README says, by split and by language', () => {
    expect(report.overall).toEqual({ total: 100, exact: 100, unsafe: 0, invalid: 0 });
    expect(report.bySplit).toEqual({
      dev: { total: 75, exact: 75, unsafe: 0, invalid: 0 },
      holdout: { total: 25, exact: 25, unsafe: 0, invalid: 0 },
    });
    expect(report.byLang).toEqual({
      hi: { total: 20, exact: 20, unsafe: 0, invalid: 0 },
      hinglish: { total: 61, exact: 61, unsafe: 0, invalid: 0 },
      en: { total: 19, exact: 19, unsafe: 0, invalid: 0 },
    });
    expect(report.mismatches.map((outcome) => outcome.record.id)).toEqual([]);
  });

  it('meets the plan targets on this set', () => {
    expect(checkTargets(report)).toEqual({ met: true, problems: [] });
  });
});
