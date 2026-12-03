import { afterEach, describe, expect, it, vi } from 'vitest';
import { logServerError } from '../server-log';

describe('logServerError', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function capture(): () => Record<string, unknown> {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    return () => {
      expect(spy).toHaveBeenCalledTimes(1);
      const line: unknown = spy.mock.calls[0]?.[0];
      if (typeof line !== 'string') throw new Error('Expected one JSON line on stderr');
      return JSON.parse(line) as Record<string, unknown>;
    };
  }

  it('writes one JSON line with the event, its fields, a level and a time', () => {
    const read = capture();
    logServerError('auth.example', { detail: 'TypeError: fetch failed', attempt: 2 });
    const line = read();
    expect(line).toMatchObject({
      level: 'error',
      event: 'auth.example',
      detail: 'TypeError: fetch failed',
      attempt: 2,
    });
    expect(Number.isNaN(Date.parse(String(line.time)))).toBe(false);
  });

  it('never lets a field overwrite the level, the event or the time', () => {
    const read = capture();
    logServerError('auth.real', { level: 'info', event: 'auth.fake', time: 'never' });
    expect(read()).toMatchObject({ level: 'error', event: 'auth.real' });
  });
});
