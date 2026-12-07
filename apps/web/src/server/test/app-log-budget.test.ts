import { describe, expect, it } from 'vitest';
import { APP_LOG_LINES_PER_MINUTE, createLogBudget } from '../app-log-budget';

const START = Date.UTC(2026, 11, 8, 9, 0);

describe('createLogBudget', () => {
  it('keeps 60 lines a minute and drops the rest', () => {
    const take = createLogBudget();
    const answers = Array.from({ length: 62 }, () => take(START + 1000).keep);
    expect(answers.filter(Boolean)).toHaveLength(APP_LOG_LINES_PER_MINUTE);
    expect(answers.slice(-2)).toEqual([false, false]);
  });

  it('tells the first line of the next minute how many were dropped, once', () => {
    const take = createLogBudget(2);
    for (let i = 0; i < 5; i += 1) take(START);
    expect(take(START + 59_999)).toEqual({ keep: false, newWindow: false, droppedBefore: 0 });
    expect(take(START + 60_000)).toEqual({ keep: true, newWindow: true, droppedBefore: 4 });
    expect(take(START + 60_001)).toEqual({ keep: true, newWindow: false, droppedBefore: 0 });
  });

  it('starts a new window when the clock steps back', () => {
    const take = createLogBudget(1);
    take(START);
    expect(take(START).keep).toBe(false);
    expect(take(START - 1)).toEqual({ keep: true, newWindow: true, droppedBefore: 1 });
  });
});
