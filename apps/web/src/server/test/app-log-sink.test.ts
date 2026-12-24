import { DbError, MAX_APP_LOG_FIELDS, writeAppLog, type Db, type NewAppLog } from '@voxsol/db';
import { describe, expect, it, vi } from 'vitest';
import {
  createAppLogSink,
  storableFields,
  WITHHELD,
  type AppLogLine,
  type AppLogSinkDeps,
  type ConsoleTransport,
} from '../app-log-sink';
import { startTestDatabase } from './support/test-database';

const POOL = { fake: true } as unknown as Db;
const LINE: AppLogLine = {
  level: 'error',
  event: 'portfolio.price_unavailable',
  fields: { provider: 'jupiter', status: 503, retried: true, detail: null },
};
const ENTRY: NewAppLog = { level: 'error', event: LINE.event, fields: LINE.fields };

/** A sink whose `after` only queues the task, so a test runs it when the "response" is done. */
function harness(overrides: Partial<AppLogSinkDeps> = {}) {
  const queued: (() => Promise<void>)[] = [];
  const write = vi.fn<AppLogSinkDeps['write']>(() => Promise.resolve());
  let now = Date.UTC(2026, 11, 8, 9, 0);
  const deps: AppLogSinkDeps = {
    access: () => ({ ok: true, db: POOL }),
    schedule: (task) => {
      queued.push(task);
    },
    write,
    building: () => false,
    now: () => now,
    ...overrides,
  };
  const onFailure = vi.fn<ConsoleTransport>();
  const sink = createAppLogSink(deps);
  const keep = (line: AppLogLine = LINE): void => {
    sink(line, onFailure);
  };
  const runQueued = async (): Promise<void> => {
    for (const task of queued.splice(0)) await task();
  };
  const advance = (ms: number): void => {
    now += ms;
  };
  return { keep, write, onFailure, queued, runQueued, advance };
}

describe('the app log sink writes', () => {
  it('only after the response, so the request never waits for it', async () => {
    const { keep, write, onFailure, queued, runQueued } = harness();
    keep();
    expect(write).not.toHaveBeenCalled();
    expect(queued).toHaveLength(1);
    await runQueued();
    expect(write).toHaveBeenCalledWith(POOL, [ENTRY]);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("a request's lines in one statement; the other flushes find nothing to do", async () => {
    const { keep, write, queued, runQueued } = harness();
    keep();
    keep({ ...LINE, event: 'portfolio.second' });
    expect(queued).toHaveLength(2);
    await runQueued();
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]?.[1].map((line) => line.event)).toEqual([
      'portfolio.price_unavailable',
      'portfolio.second',
    ]);
  });

  it('later lines even when a scheduled flush never runs (its request was killed)', async () => {
    const { keep, write, queued, runQueued } = harness();
    keep();
    queued.splice(0); // that request hit its time limit: its after() callback is gone
    keep({ ...LINE, event: 'portfolio.later' });
    await runQueued();
    expect(write.mock.calls.flatMap(([, lines]) => lines.map((line) => line.event))).toEqual([
      'portfolio.price_unavailable',
      'portfolio.later',
    ]);
  });

  it('at most 120 waiting lines, dropping the oldest and counting them in the notice', async () => {
    const { keep, write, onFailure, queued, runQueued, advance } = harness();
    for (let minute = 0; minute < 3; minute += 1) {
      for (let i = 0; i < 50; i += 1) keep({ ...LINE, event: `minute.m${String(minute)}` });
      queued.splice(0); // no flush ever runs
      advance(60_000);
    }
    keep();
    await runQueued();
    const written = write.mock.calls.flatMap(([, lines]) => lines);
    expect(written).toHaveLength(120);
    expect(written.filter((line) => line.event === 'minute.m0')).toHaveLength(18);
    const notice = {
      level: 'warn',
      event: 'observability.app_log_dropped',
      fields: { dropped: 30 },
    };
    expect(written).toContainEqual(notice);
    expect(onFailure).toHaveBeenCalledWith('warn', 'observability.app_log_dropped', {
      dropped: 30,
    });
  });

  it('every good line of a batch, and the notice, when the database refuses one line', async () => {
    const write = vi.fn<AppLogSinkDeps['write']>((_db, lines) =>
      lines.some((line) => line.event === 'Bad Event')
        ? Promise.reject(new DbError('invalid_input'))
        : Promise.resolve(),
    );
    const { keep, onFailure, runQueued, advance } = harness({ write });
    for (let i = 0; i < 61; i += 1) keep();
    await runQueued();
    advance(60_000);
    keep({ ...LINE, event: 'Bad Event' });
    keep({ ...LINE, event: 'portfolio.after_bad' });
    await runQueued();
    const stored = write.mock.calls
      .filter(([, lines]) => lines.length === 1 && lines[0]?.event !== 'Bad Event')
      .map(([, lines]) => lines[0]?.event);
    expect(stored).toEqual(['observability.app_log_dropped', 'portfolio.after_bad']);
    expect(onFailure).toHaveBeenCalledWith('error', 'observability.app_log_write_failed', {
      lines: 1,
      dbError: 'invalid_input',
      failure: 'DbError (invalid_input)',
    });
  });

  it('nothing without a configured database, or while next build runs', () => {
    const none = harness({ access: () => ({ ok: false, reason: 'certificate_missing' }) });
    none.keep();
    expect(none.queued).toHaveLength(0);
    const access = vi.fn<AppLogSinkDeps['access']>(() => ({ ok: true, db: POOL }));
    const building = harness({ access, building: () => true });
    building.keep();
    expect(building.queued).toHaveLength(0);
    expect(access).not.toHaveBeenCalled();
  });
});

describe('the app log sink never throws', () => {
  it('when the write fails: one console line, no second write', async () => {
    const write = vi.fn<AppLogSinkDeps['write']>(() => Promise.reject(new DbError('unavailable')));
    const { keep, onFailure, runQueued } = harness({ write });
    keep();
    await expect(runQueued()).resolves.toBeUndefined();
    expect(write).toHaveBeenCalledTimes(1);
    expect(onFailure).toHaveBeenCalledWith('error', 'observability.app_log_write_failed', {
      lines: 1,
      dbError: 'unavailable',
      failure: 'DbError (unavailable)',
    });
  });

  it('when getting the database throws, as a logger inside a catch block would suffer', () => {
    const { keep, onFailure } = harness({
      access: () => {
        throw new DbError('database_error');
      },
    });
    expect(() => {
      keep();
    }).not.toThrow();
    expect(onFailure).toHaveBeenCalledWith('error', 'observability.app_log_skipped', {
      lines: 1,
      dbError: 'database_error',
      failure: 'DbError (database_error)',
    });
  });

  it('outside a request, keeping the line for the next request to write', async () => {
    const tasks: (() => Promise<void>)[] = [];
    let inRequest = false;
    const { keep, write, onFailure } = harness({
      schedule: (task) => {
        if (!inRequest) throw new Error('`after` was called outside a request scope.');
        tasks.push(task);
      },
    });
    expect(() => {
      keep();
    }).not.toThrow();
    inRequest = true;
    keep({ ...LINE, event: 'portfolio.in_request' });
    for (const task of tasks) await task();
    expect(write.mock.calls[0]?.[1].map((line) => line.event)).toEqual([
      'portfolio.price_unavailable',
      'portfolio.in_request',
    ]);
    expect(onFailure).not.toHaveBeenCalled();
  });

  it('and never repeats a failure message that could carry a password', async () => {
    const leaky = new Error('connect to postgresql://voxsol_app:s3cret@host failed');
    const { keep, onFailure, runQueued } = harness({ write: () => Promise.reject(leaky) });
    keep();
    await runQueued();
    expect(JSON.stringify(onFailure.mock.calls)).not.toContain('s3cret');
  });
});

describe('the app log sink budget', () => {
  it('writes 60 lines a minute, then reports the dropped ones once, next minute', async () => {
    const { keep, write, onFailure, runQueued, advance } = harness();
    for (let i = 0; i < 75; i += 1) keep();
    await runQueued();
    expect(write.mock.calls.flatMap(([, lines]) => lines)).toHaveLength(60);
    expect(onFailure).not.toHaveBeenCalled();
    advance(60_000);
    keep();
    await runQueued();
    const next = write.mock.calls.at(-1)?.[1] ?? [];
    expect(next).toEqual([
      { level: 'warn', event: 'observability.app_log_dropped', fields: { dropped: 15 } },
      ENTRY,
    ]);
    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(onFailure).toHaveBeenCalledWith('warn', 'observability.app_log_dropped', {
      dropped: 15,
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

  it('nulls numbers that are not finite, and counts a field with an odd name as left out', () => {
    expect(storableFields({ 'bad key': 1, ok: Number.NaN, inf: Infinity })).toEqual({
      ok: null,
      inf: null,
      fieldsLeftOut: 1,
    });
  });

  it('keeps as many fields as a line may carry, and says how many it left out', () => {
    const line = (count: number) =>
      Object.fromEntries(Array.from({ length: count }, (_, i) => [`f${String(i)}`, i]));
    expect(storableFields(line(MAX_APP_LOG_FIELDS))).toEqual(line(MAX_APP_LOG_FIELDS));
    expect(storableFields(line(MAX_APP_LOG_FIELDS + 8))).toEqual({
      ...line(MAX_APP_LOG_FIELDS - 1),
      fieldsLeftOut: 9,
    });
  });
});

describe('a line as wide as the sink lets it be', () => {
  // Hindi text and quotes: more bytes than characters, and more in JSON than on their own.
  const TEXTS = [
    'x'.repeat(200),
    'ज'.repeat(200),
    '"'.repeat(200),
    'नमस्ते "जी"\n'.repeat(20),
    null,
    7,
  ];

  it('is one the table takes, whatever its fields hold', async () => {
    const database = await startTestDatabase();
    try {
      for (let shift = 0; shift < TEXTS.length; shift += 1) {
        const all = Object.fromEntries(
          Array.from({ length: 40 }, (_, i) => [`f${String(i)}`, TEXTS[(i + shift) % 6] ?? null]),
        );
        const fields = storableFields(all);
        expect(fields.fieldsLeftOut).toBe(40 - (Object.keys(fields).length - 1));
        await writeAppLog(database.app, { level: 'info', event: 'log.width', fields });
      }
    } finally {
      await database.stop();
    }
  });
});
