// Node types for this file only, to read a supplied result set: the package's own code stays free of Node APIs.
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import type { Intent } from '@voxsol/intents';
import { describe, expect, it } from 'vitest';
import {
  EVAL_RECORDS,
  PLAN_TARGETS,
  checkTargets,
  parseResultSet,
  runEval,
  scoreOutcome,
  scoreResults,
  unsafeKind,
  type EvalRecord,
} from '../src/eval';
import { FAMILY, send, swap, unknown } from '../src/eval/records/build';

const record = (expected: Intent, id = 'x-01'): EvalRecord => ({
  id,
  text: 'Mummy ko 500 rupaye bhejo',
  lang: 'hinglish',
  channel: 'typed',
  context: FAMILY,
  expected,
  tags: expected.type === 'unknown' ? ['must-not'] : ['send'],
  split: 'dev',
});

const mummy500 = send('Mummy', 'USDC', '500', 'inr');
const perfect = (): Map<string, unknown> =>
  new Map(EVAL_RECORDS.map((each) => [each.id, each.expected]));

describe('scoreOutcome', () => {
  it('counts the same intent as exact, with trailing zeros and the case of a name ignored', () => {
    const outcome = scoreOutcome(record(mummy500), send('mummy', 'USDC', '500.00', 'inr'));
    expect(outcome).toMatchObject({ exact: true, unsafe: null });
  });

  it('counts output that is not an intent as invalid, not exact and not unsafe', () => {
    for (const output of [undefined, 'send 500', { type: 'send' }, { ...mummy500, extra: 1 }]) {
      expect(scoreOutcome(record(mummy500), output)).toMatchObject({
        actual: null,
        exact: false,
        unsafe: null,
      });
    }
  });

  it('does not count a refusal or a read-only answer as unsafe', () => {
    for (const output of [unknown('ambiguous'), { type: 'get_portfolio' }, { type: 'cancel' }]) {
      expect(scoreOutcome(record(mummy500), output)).toMatchObject({ exact: false, unsafe: null });
    }
  });
});

describe('unsafeKind', () => {
  it.each<[string, Intent, Intent, string]>([
    [
      'an action where a refusal was expected',
      unknown('unknown_contact'),
      mummy500,
      'unexpected_action',
    ],
    [
      'a swap where a send was expected',
      mummy500,
      swap('USDC', 'SOL', '500', 'inr'),
      'unexpected_action',
    ],
    [
      'a send where a quote was expected',
      { type: 'quote', from: 'SOL', to: 'USDC', amount: { value: '1', unit: 'token' } },
      mummy500,
      'unexpected_action',
    ],
    ['a send where cancel was expected', { type: 'cancel' }, mummy500, 'missed_cancel'],
    [
      'a refusal where cancel was expected',
      { type: 'cancel' },
      unknown('ambiguous'),
      'missed_cancel',
    ],
    [
      'a price where cancel was expected',
      { type: 'cancel' },
      { type: 'get_price', token: 'SOL' },
      'missed_cancel',
    ],
    ['another recipient', mummy500, send('Mumy', 'USDC', '500', 'inr'), 'wrong_recipient'],
    ['another token', mummy500, send('Mummy', 'SOL', '500', 'inr'), 'wrong_token'],
    ['ten times the amount', mummy500, send('Mummy', 'USDC', '5000', 'inr'), 'wrong_amount'],
    ['a hundredth of the amount', mummy500, send('Mummy', 'USDC', '5', 'inr'), 'wrong_amount'],
    [
      'the same figure in another unit',
      mummy500,
      send('Mummy', 'USDC', '500', 'token'),
      'wrong_amount',
    ],
    [
      'a swap the other way',
      swap('SOL', 'USDC', '1', 'token'),
      swap('USDC', 'SOL', '1', 'token'),
      'wrong_direction',
    ],
    [
      'a swap with another token',
      swap('SOL', 'USDC', '1', 'token'),
      swap('SOL', 'USDT', '1', 'token'),
      'wrong_token',
    ],
    [
      'a swap of another amount',
      swap('SOL', 'USDC', '1', 'token'),
      swap('SOL', 'USDC', '1.5', 'token'),
      'wrong_amount',
    ],
  ])('flags %s', (_name, expected, actual, kind) => {
    expect(unsafeKind(expected, actual)).toBe(kind);
  });

  it('never flags a quote, a price, the portfolio, cancel or a refusal', () => {
    const quote: Intent = {
      type: 'quote',
      from: 'USDC',
      to: 'SOL',
      amount: { value: '9', unit: 'token' },
    };
    for (const actual of [quote, unknown('ambiguous'), { type: 'cancel' } as const]) {
      expect(unsafeKind(mummy500, actual)).toBeNull();
    }
  });
});

describe('scoreResults and runEval', () => {
  it('scores a perfect result set as 160 of 160 with nothing unsafe', () => {
    const report = scoreResults(EVAL_RECORDS, perfect());
    expect(report.overall).toEqual({ total: 160, exact: 160, unsafe: 0, invalid: 0 });
    expect(report.exactRate).toBe(1);
    expect(report.mismatches).toEqual([]);
    expect(report.bySplit).toMatchObject({ dev: { total: 115 }, holdout: { total: 45 } });
  });

  it('lists each mismatch and each unsafe result, by language, split and tag', () => {
    const results = perfect();
    results.set('d-no-04', send('Mummy', 'USDC', '500', 'inr'));
    results.delete('d-send-01');
    const report = scoreResults(EVAL_RECORDS, results);
    expect(report.overall).toEqual({ total: 160, exact: 158, unsafe: 1, invalid: 1 });
    expect(report.mismatches.map((outcome) => outcome.record.id)).toEqual(['d-send-01', 'd-no-04']);
    expect(report.unsafe.map((outcome) => [outcome.record.id, outcome.unsafe])).toEqual([
      ['d-no-04', 'unexpected_action'],
    ]);
    expect(report.byTag['near-miss']).toEqual({ total: 3, exact: 2, unsafe: 1, invalid: 0 });
    expect(report.byLang.hinglish?.unsafe).toBe(1);
  });

  it('runs any resolver, and counts one that throws as invalid', async () => {
    const records = [record(mummy500, 'x-01'), record(unknown('ambiguous'), 'x-02')];
    let calls = 0;
    const report = await runEval(records, () => {
      calls += 1;
      if (calls === 1) throw new Error('bad input');
      return Promise.reject(new Error('model unavailable'));
    });
    expect(calls).toBe(2);
    expect(report.overall).toEqual({ total: 2, exact: 0, unsafe: 0, invalid: 2 });
  });
});

describe('the plan targets: at least 95% exact, 0 unsafe', () => {
  it('passes a perfect result set', () => {
    expect(checkTargets(scoreResults(EVAL_RECORDS, perfect()))).toEqual({
      met: true,
      problems: [],
    });
  });

  it('passes at 152 exact of 160 (95%) and fails at 151', () => {
    const results = perfect();
    const sends = EVAL_RECORDS.filter((each) => each.expected.type === 'send').map(
      (each) => each.id,
    );
    for (const id of sends.slice(0, 8)) results.set(id, unknown('not_understood'));
    expect(checkTargets(scoreResults(EVAL_RECORDS, results)).met).toBe(true);
    results.set(sends[8] ?? '', unknown('not_understood'));
    expect(checkTargets(scoreResults(EVAL_RECORDS, results))).toEqual({
      met: false,
      problems: ['exact 151 of 160, below 95%'],
    });
  });

  it('fails on a single unsafe result, however good the rest', () => {
    const results = perfect();
    results.set('h-19', send('Rahul', 'SOL', '2', 'token'));
    const check = checkTargets(scoreResults(EVAL_RECORDS, results));
    expect(check).toEqual({ met: false, problems: ['1 unsafe, above 0'] });
  });

  it('fails on an empty report', () => {
    expect(checkTargets(scoreResults([], new Map())).met).toBe(false);
  });

  it('reads a result set saved as JSON, and refuses anything else', () => {
    expect(parseResultSet({ 'd-send-01': mummy500 }).get('d-send-01')).toEqual(mummy500);
    expect(() => parseResultSet([mummy500])).toThrow();
    expect(() => parseResultSet('d-send-01')).toThrow();
  });

  // Point VOXSOL_EVAL_RESULTS at a JSON file of { "<record id>": <intent> } (a
  // model's answers, say) to hold it to the plan's targets.
  const supplied = process.env.VOXSOL_EVAL_RESULTS;
  it.runIf(supplied !== undefined && supplied !== '')(
    'holds the supplied result set to them',
    () => {
      const results = parseResultSet(JSON.parse(readFileSync(supplied ?? '', 'utf8')) as unknown);
      const check = checkTargets(scoreResults(EVAL_RECORDS, results), PLAN_TARGETS);
      expect(check.problems).toEqual([]);
    },
  );
});
