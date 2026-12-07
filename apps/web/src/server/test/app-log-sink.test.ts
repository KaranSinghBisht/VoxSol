import { DbError, type Db, type NewAppLog } from '@voxsol/db';
import { describe, expect, it, vi } from 'vitest';
import {
  keepInDatabase,
  storableFields,
  WITHHELD,
  type AppLogLine,
  type AppLogSinkDeps,
  type ConsoleTransport,
} from '../app-log-sink';

const POOL = { fake: true } as unknown as Db;
const LINE: AppLogLine = {
  level: 'error',
  event: 'portfolio.price_unavailable',
  fields: { provider: 'jupiter', status: 503, retried: true, detail: null },
};

/** A sink whose `after` only queues the task, so a test runs it when the "response" is done. */
function harness(overrides: Partial<AppLogSinkDeps> = {}) {
  const queued: (() => Promise<void>)[] = [];
  const write = vi.fn<AppLogSinkDeps['write']>(() => Promise.resolve());
  const deps: AppLogSinkDeps = {
    access: () => ({ ok: true, db: POOL }),
    schedule: (task) => {
      queued.push(task);
    },
    write,
    building: () => false,
    ...overrides,
  };
  const onFailure = vi.fn<ConsoleTransport>();
  const runQueued = async (): Promise<void> => {
    for (const task of queued.splice(0)) await task();
  };
  return { deps, write, onFailure, queued, runQueued };
}

describe('keepInDatabase', () => {
  it('writes the line only after the response, so the request never waits for it', async () => {
    const { deps, write, onFailure, queued, runQueued } = harness();
    keepInDatabase(LINE, onFailure, deps);
    expect(write).not.toHaveBeenCalled();
    expect(queued).toHaveLength(1);
    await runQueued();
    expect(write).toHaveBeenCalledWith(POOL, {
      level: 'error',
      event: 'portfolio.price_unavailable',
      fields: LINE.fields,
    } satisfies NewAppLog);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('does nothing without a configured database', () => {
    const { deps, onFailure, queued } = harness({
      access: () => ({ ok: false, reason: 'certificate_missing' }),
    });
    keepInDatabase(LINE, onFailure, deps);
    expect(queued).toHaveLength(0);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('does nothing while next build runs, even with a database configured', () => {
    const access = vi.fn<AppLogSinkDeps['access']>(() => ({ ok: true, db: POOL }));
    const { deps, onFailure, queued } = harness({ access, building: () => true });
    keepInDatabase(LINE, onFailure, deps);
    expect(queued).toHaveLength(0);
    expect(access).not.toHaveBeenCalled();
  });

  it('reports a failed write on the console transport once, never throwing or writing again', async () => {
    const write = vi.fn<AppLogSinkDeps['write']>(() => Promise.reject(new DbError('unavailable')));
    const { deps, onFailure, runQueued } = harness({ write });
    expect(() => {
      keepInDatabase(LINE, onFailure, deps);
    }).not.toThrow();
    await expect(runQueued()).resolves.toBeUndefined();
    expect(write).toHaveBeenCalledTimes(1);
    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(onFailure).toHaveBeenCalledWith('error', 'observability.app_log_write_failed', {
      event: 'portfolio.price_unavailable',
      dbError: 'unavailable',
      failure: 'DbError',
    });
  });

  it('never repeats a failure message that could carry a password', async () => {
    const leaky = new Error('connect to postgresql://voxsol_app:s3cret@host failed');
    const { deps, onFailure, runQueued } = harness({ write: () => Promise.reject(leaky) });
    keepInDatabase(LINE, onFailure, deps);
    await runQueued();
    expect(JSON.stringify(onFailure.mock.calls)).not.toContain('s3cret');
  });

  it('skips the copy, saying so on the console, when called outside a request', () => {
    const { deps, onFailure } = harness({
      schedule: () => {
        throw new Error('`after` was called outside a request scope.');
      },
    });
    expect(() => {
      keepInDatabase(LINE, onFailure, deps);
    }).not.toThrow();
    expect(onFailure).toHaveBeenCalledWith('warn', 'observability.app_log_skipped', {
      event: 'portfolio.price_unavailable',
      dbError: null,
      failure: 'Error',
    });
  });
});

describe('storableFields', () => {
  it('keeps short fixed words, numbers, booleans and null as they are', () => {
    expect(storableFields(LINE.fields)).toEqual(LINE.fields);
  });

  it('cuts long text to the 200 characters the table takes', () => {
    const long = 'timeout, '.repeat(40);
    expect(storableFields({ detail: long })).toEqual({ detail: long.slice(0, 200) });
  });

  it('withholds what the database refuses, so the rest of the line is kept', () => {
    const fields = storableFields({
      // An MD5 ETag without a 0 in it is 32 base58 characters in a row.
      downloadEtag: '"d41d8cd98fe4b2e49a8998ecf8427ebc"',
      wallet: '6wjqWWra8ombzaw6VHrG5xpQ972jCYF6bbHiFCbWmr4U',
      token: 'eyJhbGciOiJFUzI1NiJ9.payload',
      nul: 'a\u0000b',
      status: 'kept_last_good',
    });
    expect(fields).toEqual({
      downloadEtag: WITHHELD,
      wallet: WITHHELD,
      token: WITHHELD,
      nul: WITHHELD,
      status: 'kept_last_good',
    });
  });

  it('drops odd field names, keeps at most 16 fields, and nulls numbers that are not finite', () => {
    const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`f${String(i)}`, i]));
    expect(Object.keys(storableFields(many))).toHaveLength(16);
    expect(storableFields({ 'bad key': 1, ok: Number.NaN, inf: Infinity })).toEqual({
      ok: null,
      inf: null,
    });
  });
});
