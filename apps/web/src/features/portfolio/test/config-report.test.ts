import { describe, expect, it, vi } from 'vitest';
import type { ServerLog } from '@/observability/server-log';
import { CONFIG_REPORT_EVERY_MS, reportConfigProblem } from '../server/config-report';

/** A clock the test moves by hand. */
function clock() {
  let now = 1_000_000;
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('reportConfigProblem', () => {
  it('logs a problem once, then again only after 10 minutes', () => {
    const log = vi.fn<ServerLog>();
    const time = clock();
    const report = () => {
      reportConfigProblem(
        log,
        'portfolio.prices_key_unavailable',
        { jupiter: 'missing' },
        time.now,
      );
    };
    report();
    report();
    time.advance(CONFIG_REPORT_EVERY_MS - 1);
    report();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('portfolio.prices_key_unavailable', { jupiter: 'missing' });

    time.advance(1);
    report();
    expect(log).toHaveBeenCalledTimes(2);
  });

  it('logs a different problem at once', () => {
    const log = vi.fn<ServerLog>();
    const time = clock();
    reportConfigProblem(log, 'portfolio.prices_key_unavailable', { jupiter: 'missing' }, time.now);
    reportConfigProblem(
      log,
      'portfolio.prices_key_unavailable',
      { jupiter: 'malformed' },
      time.now,
    );
    reportConfigProblem(log, 'other.event', { jupiter: 'missing' }, time.now);
    expect(log).toHaveBeenCalledTimes(3);
  });

  it('logs again when the clock steps backwards', () => {
    const log = vi.fn<ServerLog>();
    const time = clock();
    reportConfigProblem(log, 'event', { state: 'missing' }, time.now);
    time.advance(-1);
    reportConfigProblem(log, 'event', { state: 'missing' }, time.now);
    expect(log).toHaveBeenCalledTimes(2);
  });

  it('keeps a separate record for each log', () => {
    const first = vi.fn<ServerLog>();
    const second = vi.fn<ServerLog>();
    const time = clock();
    reportConfigProblem(first, 'event', { state: 'missing' }, time.now);
    reportConfigProblem(second, 'event', { state: 'missing' }, time.now);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });
});
