import { describe, expect, it } from 'vitest';
import { parseCommand } from '../src';
import { EVAL_RECORDS, runEval } from '../src/eval';

describe('the rule-based parser on the eval set', async () => {
  const report = await runEval(EVAL_RECORDS, parseCommand);

  // The parser as it stood when the 60 records of 7 Dec were added, before
  // any rule changed for them: unsafe on 37. The next commits fix that.
  it('scores what it scored before the rework', () => {
    expect(report.overall).toEqual({ total: 160, exact: 104, unsafe: 37, invalid: 0 });
    expect(report.bySplit).toEqual({
      dev: { total: 115, exact: 76, unsafe: 27, invalid: 0 },
      holdout: { total: 45, exact: 28, unsafe: 10, invalid: 0 },
    });
  });
});
