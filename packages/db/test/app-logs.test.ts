import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pruneAppLogs, writeAppLog } from '../src/app-logs/app-logs.ts';
import { startTestDatabase, type TestDatabase } from './support/database.ts';
import { address, expectDbError, signature } from './support/fixtures.ts';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
});

afterAll(async () => {
  await database.stop();
});

/** Fixed dates in the past, so the database's own clock never decides a test. */
const DAY = 24 * 60 * 60 * 1000;
const JAN_1 = new Date('2026-01-01T00:00:00.000Z');
const daysAfter = (days: number): Date => new Date(JAN_1.getTime() + days * DAY);

async function loggedEvents(): Promise<string[]> {
  const rows = await database.asOwner(
    (sql) => sql`select event from voxsol.app_logs order by logged_at, id`,
  );
  return rows.map((row) => String(row.event));
}

describe('writeAppLog', () => {
  it('writes an event name and fixed fields', async () => {
    await writeAppLog(
      database.app,
      {
        level: 'error',
        event: 'portfolio.price_unavailable',
        fields: { provider: 'jupiter', status: 503, retried: true, detail: null },
      },
      daysAfter(0),
    );
    const rows = await database.asOwner(
      (sql) =>
        sql`select level, fields from voxsol.app_logs where event = 'portfolio.price_unavailable'`,
    );
    expect(rows[0]).toEqual({
      level: 'error',
      fields: { provider: 'jupiter', status: 503, retried: true, detail: null },
    });
  });

  it('refuses addresses, signatures, tokens, nested values, long text and odd names', async () => {
    const at = daysAfter(0);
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
    for (const line of bad)
      await expectDbError(writeAppLog(database.app, line as never, at), 'invalid_input');
  });

  it('can not be read back or deleted by the app', async () => {
    await expect(database.app`select * from voxsol.app_logs`).rejects.toThrow();
  });
});

describe('pruneAppLogs', () => {
  it('deletes exactly the lines older than 180 days', async () => {
    await writeAppLog(database.app, { level: 'info', event: 'test.old' }, daysAfter(10));
    await writeAppLog(database.app, { level: 'info', event: 'test.edge' }, daysAfter(20));
    await writeAppLog(database.app, { level: 'info', event: 'test.new' }, daysAfter(30));
    const before = await loggedEvents();
    expect(await pruneAppLogs(database.app, daysAfter(200))).toBe(2);
    const after = await loggedEvents();
    expect(before.filter((event) => !after.includes(event)).sort()).toEqual([
      'portfolio.price_unavailable',
      'test.old',
    ]);
    expect(after).toContain('test.edge');
    expect(await pruneAppLogs(database.app, daysAfter(200))).toBe(0);
  });

  it('never deletes past the database clock, whatever the caller says the time is', async () => {
    const realNow = await database.asOwner((sql) => sql`select now() as now`);
    const recent = new Date((realNow[0]?.now as Date).getTime() - DAY);
    await writeAppLog(database.app, { level: 'warn', event: 'test.recent' }, recent);
    await pruneAppLogs(database.app, new Date('2999-01-01T00:00:00.000Z'));
    expect(await loggedEvents()).toContain('test.recent');
  });
});
