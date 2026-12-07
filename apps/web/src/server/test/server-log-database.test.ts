import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  logServerError,
  logServerInfo,
  logServerWarning,
  writeConsoleLine,
} from '@/observability/server-log';
import { keepInDatabase } from '../app-log-sink';

vi.mock('../app-log-sink', () => ({ keepInDatabase: vi.fn() }));

/** The server log's levels, and that every line is also handed to the database sink. */
describe('the server log', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(keepInDatabase).mockReset();
  });

  it.each([
    ['info', logServerInfo, 'log'],
    ['warn', logServerWarning, 'warn'],
    ['error', logServerError, 'error'],
  ] as const)('writes %s lines to console.%s', (level, log, method) => {
    const spy = vi.spyOn(console, method).mockImplementation(() => undefined);
    log('jobs.example', { count: 2 });
    expect(spy).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(spy.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(line).toMatchObject({ level, event: 'jobs.example', count: 2 });
  });

  it('hands every line to the database sink, with the console transport for its failures', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    logServerError('auth.example', { attempt: 2 });
    expect(keepInDatabase).toHaveBeenCalledTimes(1);
    expect(keepInDatabase).toHaveBeenCalledWith(
      { level: 'error', event: 'auth.example', fields: { attempt: 2 } },
      writeConsoleLine,
    );
  });

  it('writes a console line without touching the database sink', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    writeConsoleLine('error', 'observability.app_log_write_failed', { event: 'x' });
    expect(keepInDatabase).not.toHaveBeenCalled();
  });
});
