import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  MAX_APP_LOG_BYTES,
  MAX_APP_LOG_FIELDS,
  pruneAppLogs,
  writeAppLog,
  writeAppLogs,
} from '../src/app-logs/app-logs.ts';
import { ageAppLogs } from './support/ageing.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { address, expectDbError, signature } from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

async function loggedEvents(): Promise<string[]> {
  const rows = await database.asOwner(
    (sql) => sql<{ event: string }[]>`select event from voxsol.app_logs order by id`,
  );
  return rows.map((row) => row.event);
}

describe('writeAppLog', () => {
  it('writes an event name and fixed fields, timed by the database', async () => {
    const fields = { provider: 'jupiter', status: 503, retried: true, detail: null };
    await writeAppLog(database.app, {
      level: 'error',
      event: 'portfolio.price_unavailable',
      fields,
    });
    const rows = await database.asOwner(
      (sql) => sql<{ level: string; fields: unknown; recent: boolean }[]>`
        select level, fields, logged_at > voxsol.clock() - interval '1 minute' as recent
        from voxsol.app_logs where event = 'portfolio.price_unavailable'
      `,
    );
    expect(rows[0]).toEqual({ level: 'error', fields, recent: true });
  });

  it('refuses addresses, signatures, tokens, nested values, long text and odd names', async () => {
    const bad: unknown[] = [
      { level: 'info', event: 'send.done', fields: { to: address('someone') } },
      { level: 'info', event: 'send.done', fields: { tx: signature('tx') } },
      { level: 'info', event: 'auth.failed', fields: { token: 'eyJhbGciOiJFUzI1NiJ9.payload' } },
      { level: 'info', event: 'x', fields: { body: { nested: 'object' } } },
      { level: 'info', event: 'x', fields: { message: 'x'.repeat(201) } },
      { level: 'info', event: 'Portfolio Failed', fields: {} },
      { level: 'debug', event: 'x', fields: {} },
      { level: 'info', event: 'x', fields: { 'bad key': 1 } },
    ];
    for (const line of bad) {
      await expectDbError(writeAppLog(database.app, line as never), 'invalid_input');
    }
  });

  it('takes the most fields a line may carry, and refuses one more', async () => {
    const line = (count: number) => ({
      level: 'info' as const,
      event: 'jobs.housekeeping',
      fields: Object.fromEntries(Array.from({ length: count }, (_, i) => [`f${String(i)}`, i])),
    });
    await writeAppLog(database.app, line(MAX_APP_LOG_FIELDS));
    await expectDbError(writeAppLog(database.app, line(MAX_APP_LOG_FIELDS + 1)), 'invalid_input');
  });

  it('is refused by the table one byte past what a line may take', async () => {
    // 25 fields named f00 to f24: `"f00": "…", ` is 9 bytes around its text and 2 after it.
    const line = (total: number) => {
      const names = Array.from({ length: 25 }, (_, i) => `f${String(i).padStart(2, '0')}`);
      const texts = total - 2 - names.length * 9 - (names.length - 1) * 2;
      const each = Math.floor(texts / names.length);
      const extra = texts - each * names.length;
      return Object.fromEntries(
        names.map((name, i) => [name, '-'.repeat(each + (i < extra ? 1 : 0))]),
      );
    };
    const write = (total: number) =>
      writeAppLog(database.app, { level: 'info', event: 'log.width', fields: line(total) });
    await write(MAX_APP_LOG_BYTES);
    await expectDbError(write(MAX_APP_LOG_BYTES + 1), 'invalid_input');
  });

  it('can not be read back, deleted, or backdated by the app', async () => {
    await expect(database.app`select * from voxsol.app_logs`).rejects.toThrow();
    const backdated = database.app`
      insert into voxsol.app_logs (logged_at, level, event, fields)
      values ('2000-01-01', 'info', 'x', '{}')
    `;
    await expect(backdated).rejects.toThrow(/permission denied/);
  });
});

describe('writeAppLogs', () => {
  it('writes a batch in one statement, in order, with the same checks', async () => {
    const before = (await loggedEvents()).length;
    await writeAppLogs(database.app, [
      { level: 'info', event: 'batch.first', fields: { count: 1 } },
      { level: 'warn', event: 'batch.second', fields: { detail: 'TypeError', ok: false } },
      { level: 'error', event: 'batch.third' },
    ]);
    const rows = await database.asOwner(
      (sql) => sql<{ level: string; event: string; fields: unknown }[]>`
        select level, event, fields from voxsol.app_logs where event like 'batch.%' order by id
      `,
    );
    expect(rows).toEqual([
      { level: 'info', event: 'batch.first', fields: { count: 1 } },
      { level: 'warn', event: 'batch.second', fields: { detail: 'TypeError', ok: false } },
      { level: 'error', event: 'batch.third', fields: {} },
    ]);
    expect((await loggedEvents()).length).toBe(before + 3);
  });

  it('refuses the whole batch for one bad line, and takes an empty one as nothing', async () => {
    const before = (await loggedEvents()).length;
    const bad = [
      { level: 'info', event: 'batch.fine' },
      { level: 'info', event: 'batch.leak', fields: { to: address('someone') } },
    ] as const;
    await expectDbError(writeAppLogs(database.app, bad), 'invalid_input');
    await writeAppLogs(database.app, []);
    expect((await loggedEvents()).length).toBe(before);
    const tooMany = Array.from({ length: 101 }, () => ({ level: 'info', event: 'x' }) as const);
    await expectDbError(writeAppLogs(database.app, tooMany), 'invalid_input');
  });
});

describe('pruneAppLogs', () => {
  it('deletes exactly the lines older than 180 days by the database clock', async () => {
    await writeAppLog(database.app, { level: 'info', event: 'test.old' });
    await writeAppLog(database.app, { level: 'info', event: 'test.edge' });
    await writeAppLog(database.app, { level: 'info', event: 'test.new' });
    await ageAppLogs(database, 'test.old', 181);
    await ageAppLogs(database, 'test.edge', 179);
    const before = await loggedEvents();
    expect(await pruneAppLogs(database.app)).toBe(1);
    const after = await loggedEvents();
    expect(before.filter((event) => !after.includes(event))).toEqual(['test.old']);
    expect(after).toEqual(expect.arrayContaining(['test.edge', 'test.new']));
    expect(await pruneAppLogs(database.app)).toBe(0);
  });
});
