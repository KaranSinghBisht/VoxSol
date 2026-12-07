import { DbError, type Queryable } from '@voxsol/db';
import { describe, expect, it, vi } from 'vitest';
import { loadSanctionsList } from '../sanctions-list';
import { postgresSanctionsStore } from '../server/postgres-store';
import { fullList, NOW, STAMP } from './refresh-helpers';

/**
 * A stand-in for postgres.js's tagged template: @voxsol/db exports no test
 * database, so these check how the adapter reads and refuses. Writing, the
 * conditional replace and the warnings memory are tested against Postgres
 * in packages/db (test/job-state.test.ts).
 */
function fakeDb(rows: unknown[] | Error) {
  const sql = vi.fn(() => (rows instanceof Error ? Promise.reject(rows) : Promise.resolve(rows)));
  return { db: sql as unknown as Queryable, sql };
}

describe('postgresSanctionsStore', () => {
  it('reads an empty table as no list, which screening answers "cannot say"', async () => {
    const { db } = fakeDb([]);
    const store = postgresSanctionsStore(db);
    expect(await store.read()).toBeNull();
    expect(await loadSanctionsList(store)).toEqual({ ok: false, reason: 'no_list' });
  });

  it('reads an unreachable database as "list_unavailable"', async () => {
    const { db } = fakeDb(new Error('connection refused'));
    expect(await loadSanctionsList(postgresSanctionsStore(db))).toEqual({
      ok: false,
      reason: 'list_unavailable',
    });
  });

  it("writes through the package's checks: a warning that isn't a name never reaches SQL", async () => {
    const { db, sql } = fakeDb([]);
    const store = postgresSanctionsStore(db);
    const write = store.write(fullList(NOW), { download: STAMP, warnings: ['Not A Name'] });
    await expect(write).rejects.toBeInstanceOf(DbError);
    expect(sql).not.toHaveBeenCalled();
  });
});
